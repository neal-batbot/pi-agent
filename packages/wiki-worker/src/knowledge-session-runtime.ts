import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createAgentSession, DefaultResourceLoader, SessionManager } from "@earendil-works/pi-coding-agent";
import type { EvidenceCitation, TargetContext, WikiRunEvent } from "@wiki-platform/contracts";
import { KNOWLEDGE_TOOL_NAMES, newId, nowIso } from "@wiki-platform/contracts";
import {
	createMcuDspExtensionFactory,
	type PackHost,
	renderSystemPromptAppendix,
	type SignalDraft,
	type WikiReader,
} from "@wiki-platform/pack-mcu-dsp";
import type { RetrievalClient } from "@wiki-platform/retrieval-client";
import { EventNormalizer } from "./event-normalizer.js";
import type { ModelGateway } from "./model-gateway.js";
import { createOutputAccountant, createToolPolicy } from "./tool-policy.js";
import { TurnBudget, type TurnBudgetOptions } from "./turn-budget.js";

export interface KnowledgeSessionOptions {
	readonly sessionId: string;
	readonly knowledgeSpaceId: string;
	readonly corpusRevision: string;
	readonly gateway: ModelGateway;
	readonly retrieval: RetrievalClient;
	readonly wiki: WikiReader;
	readonly budget?: TurnBudgetOptions;
	/** Isolated Pi agent directory. Defaults to an empty, platform-owned one. */
	readonly agentDir?: string;
	/** Restores the Target Context of a resumed session. */
	readonly initialTarget?: TargetContext;
	readonly onEvent: (event: WikiRunEvent) => void;
	readonly onCitation: (citation: EvidenceCitation) => void;
	readonly onSignal: (draft: SignalDraft) => void;
	/** Overridable for tests. */
	readonly newId?: () => string;
	readonly now?: () => string;
}

function isolatedAgentDir(): string {
	return path.join(tmpdir(), "wiki-platform-agent");
}

export class ToolSurfaceViolation extends Error {
	constructor(actual: readonly string[]) {
		super(
			`The agent session exposes tools [${actual.join(", ")}] but the platform permits only [${KNOWLEDGE_TOOL_NAMES.join(", ")}]. ` +
				"Refusing to serve a session that can reach a shell or the filesystem.",
		);
		this.name = "ToolSurfaceViolation";
	}
}

/**
 * One Pi AgentSession, configured so an ordinary user cannot reach anything but
 * the Domain Pack's read-only knowledge tools.
 *
 * Four independent mechanisms enforce that, because tool exposure is the single
 * failure that turns this product into a remote shell:
 *
 *   1. `noTools: "builtin"` drops Pi's read/write/edit/bash entirely.
 *   2. `tools` allowlists exactly the seven contracted names.
 *   3. `DefaultResourceLoader` runs with discovery disabled, so nothing on the
 *      host's disk — a stray `~/.pi/extensions` file — can inject a tool.
 *   4. `assertToolSurface` checks the *result* and refuses to serve the session
 *      if the first three ever fail to hold.
 */
export class KnowledgeSessionRuntime {
	private readonly options: KnowledgeSessionOptions;
	private readonly budget: TurnBudget;
	private target: TargetContext | undefined;
	private session: Awaited<ReturnType<typeof createAgentSession>>["session"] | undefined;
	private unsubscribe: (() => void) | undefined;
	private normalizer: EventNormalizer | undefined;
	private citationsThisRun: EvidenceCitation[] = [];

	constructor(options: KnowledgeSessionOptions) {
		this.options = options;
		this.budget = new TurnBudget(options.budget);
		this.target = options.initialTarget;
	}

	get activeToolNames(): string[] {
		return this.session?.getActiveToolNames() ?? [];
	}

	get targetContext(): TargetContext | undefined {
		return this.target;
	}

	async start(): Promise<void> {
		const host = this.createHost();
		const agentDir = this.options.agentDir ?? isolatedAgentDir();
		mkdirSync(agentDir, { recursive: true });
		const resourceLoader = new DefaultResourceLoader({
			cwd: process.cwd(),
			// Deliberately not the operator's `~/.pi`: an empty, platform-owned
			// directory means a file someone left in their home cannot become a
			// capability inside a user's session.
			agentDir,
			// Every discovery channel is off. The pack is injected explicitly, so the
			// session's capabilities are a property of this code, not of the host.
			noExtensions: true,
			noSkills: true,
			extensionFactories: [
				createMcuDspExtensionFactory({
					host,
					budget: {
						toolCallsUsed: () => this.budget.toolCallsUsed,
						toolCallBudget: () => this.budget.toolCallBudget,
						remainingMs: () => this.budget.remainingMs(),
						consume: () => this.budget.consumeToolCall(),
					},
				}),
			],
			appendSystemPromptOverride: (base: string[]) => [...base, renderSystemPromptAppendix()],
		} as never);
		await resourceLoader.reload();

		const model = this.options.gateway.modelRegistry.find(
			this.options.gateway.providerName,
			this.options.gateway.modelId,
		);

		const created = await createAgentSession({
			cwd: process.cwd(),
			authStorage: this.options.gateway.authStorage,
			modelRegistry: this.options.gateway.modelRegistry,
			model: model ?? undefined,
			sessionManager: SessionManager.inMemory(process.cwd()),
			resourceLoader,
			noTools: "builtin",
			tools: [...KNOWLEDGE_TOOL_NAMES],
		} as never);

		this.session = created.session;
		this.assertToolSurface();
		this.installPolicies();
	}

	/**
	 * Verifies the session's actual tool surface.
	 *
	 * Configuration expresses intent; this checks the outcome. It is cheap, it runs
	 * before the first token, and it is the assertion the Phase 1 acceptance
	 * criteria are written against.
	 */
	assertToolSurface(): void {
		const actual = [...this.activeToolNames].sort();
		const expected = [...KNOWLEDGE_TOOL_NAMES].sort();
		if (actual.join(",") !== expected.join(",")) {
			throw new ToolSurfaceViolation(actual);
		}
	}

	/**
	 * Installs the platform's tool gates *in front of* Pi's, without replacing them.
	 *
	 * `AgentSession` assigns `agent.beforeToolCall` and `agent.afterToolCall` itself
	 * — that is how it bridges the extension `tool_call` and `tool_result` hooks.
	 * Overwriting them silently disables every extension gate, including the Domain
	 * Pack's own. So the existing handlers are captured and chained: the platform
	 * policy decides first, and only a call it permits reaches the pack's gate.
	 *
	 * The budget is consumed here rather than in the pack, so it is charged exactly
	 * once no matter how many gates a call passes through.
	 */
	private installPolicies(): void {
		const session = this.requireSession();
		const agent = session.agent as unknown as Record<string, unknown>;

		const policy = createToolPolicy({
			pinnedCorpusRevision: this.options.corpusRevision,
			budget: this.budget,
			// A refusal must be recorded, but a gate can fire before a run has started
			// (or after it ended); refusing to block just because there is nowhere to
			// log it would be exactly backwards.
			onBlocked: (_tool, error) => {
				if (this.normalizer) {
					this.emit(this.normalizer.runError(error));
				}
			},
		});
		const accountant = createOutputAccountant({ budget: this.budget });

		const piBeforeToolCall = agent.beforeToolCall as
			| ((context: unknown, signal?: unknown) => Promise<unknown>)
			| undefined;
		const piAfterToolCall = agent.afterToolCall as
			| ((context: unknown, result?: unknown) => Promise<unknown>)
			| undefined;

		agent.beforeToolCall = async (context: never, signal?: never) => {
			const verdict = await policy(context);
			if (verdict) {
				return verdict;
			}
			this.budget.consumeToolCall();
			return piBeforeToolCall ? piBeforeToolCall(context, signal) : undefined;
		};

		agent.afterToolCall = async (context: never, result?: never) => {
			const overBudget = await accountant(context, result ?? {});
			if (overBudget) {
				return overBudget;
			}
			return piAfterToolCall ? piAfterToolCall(context, result) : undefined;
		};
	}

	/** Runs one user turn, streaming normalized events. */
	async prompt(
		runId: string,
		text: string,
	): Promise<{ outcome: "completed" | "aborted" | "error" | "budget_exceeded"; citations: EvidenceCitation[] }> {
		const session = this.requireSession();
		this.budget.begin();
		this.citationsThisRun = [];
		this.normalizer = new EventNormalizer({
			runId,
			sessionId: this.options.sessionId,
			now: this.options.now ?? nowIso,
		});

		this.emit(this.normalizer.runStart());
		this.unsubscribe?.();
		this.unsubscribe = session.subscribe((event) => {
			const normalized = this.requireNormalizer().fromAgentEvent(event);
			if (normalized) {
				this.emit(normalized);
			}
		});

		const deadline = setTimeout(() => {
			void session.abort();
		}, this.budget.remainingMs());

		try {
			await session.prompt(text);
			// A provider failure does not throw: Pi records it on the assistant message
			// and finishes the turn. Without this check the run would be reported as
			// completed with an empty answer — a turn that looks fine and says nothing.
			const outcome = this.requireNormalizer().hadProviderError
				? "error"
				: this.budget.outputExhausted()
					? "budget_exceeded"
					: this.budget.expired()
						? "aborted"
						: "completed";
			this.emit(this.requireNormalizer().runEnd(outcome, this.usage()));
			return { outcome, citations: this.citationsThisRun };
		} catch (error) {
			this.emit(
				this.requireNormalizer().runError({
					code: "RETRIEVAL_UNAVAILABLE",
					message: error instanceof Error ? error.message : String(error),
				}),
			);
			this.emit(this.requireNormalizer().runEnd("error", this.usage()));
			return { outcome: "error", citations: this.citationsThisRun };
		} finally {
			clearTimeout(deadline);
			this.unsubscribe?.();
			this.unsubscribe = undefined;
		}
	}

	async abort(): Promise<void> {
		await this.session?.abort();
	}

	dispose(): void {
		this.unsubscribe?.();
		this.session?.dispose();
		this.session = undefined;
	}

	private createHost(): PackHost {
		const makeId = this.options.newId ?? (() => newId());
		const clock = this.options.now ?? nowIso;
		return {
			knowledgeSpaceId: this.options.knowledgeSpaceId,
			retrieval: this.options.retrieval,
			wiki: this.options.wiki,
			corpusRevision: this.options.corpusRevision,
			getTarget: () => this.target,
			setTarget: (target) => {
				this.target = target;
			},
			recordCitation: (citation) => {
				this.citationsThisRun.push(citation);
				this.options.onCitation(citation);
				if (this.normalizer) {
					this.emit(this.normalizer.citation(citation));
				}
			},
			recordSignal: (draft) => this.options.onSignal(draft),
			newId: makeId,
			now: clock,
		};
	}

	private usage() {
		// Tokens and cost come from the provider via the normalizer; tool calls and
		// wall clock from the budget. Nothing here is estimated, because quotas and
		// billing are enforced against these numbers.
		const reported = this.normalizer?.accumulatedUsage ?? { inputTokens: 0, outputTokens: 0, costUsd: 0 };
		return {
			...reported,
			toolCalls: this.budget.toolCallsUsed,
			durationMs: this.budget.elapsedMs(),
		};
	}

	private emit(event: WikiRunEvent): void {
		this.options.onEvent(event);
	}

	private requireSession() {
		if (!this.session) {
			throw new Error("KnowledgeSessionRuntime.start() must be awaited before use");
		}
		return this.session;
	}

	private requireNormalizer(): EventNormalizer {
		if (!this.normalizer) {
			throw new Error("No run is in progress");
		}
		return this.normalizer;
	}
}
