import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createAgentSession, DefaultResourceLoader, SessionManager } from "@earendil-works/pi-coding-agent";
import type { RunUsage, WikiRunEvent } from "@wiki-platform/contracts";
import { KNOWLEDGE_TOOL_NAMES, nowIso } from "@wiki-platform/contracts";
import { createMcuDspExtensionFactory, renderSystemPromptAppendix } from "@wiki-platform/pack-mcu-dsp";
import type { GitWikiStore, WikiIndex } from "@wiki-platform/pages";
import { createWikiVfs, type WikiVfs } from "@wiki-platform/vfs";
import { EventNormalizer } from "./event-normalizer.js";
import type { ModelGateway } from "./model-gateway.js";
import { createOutputAccountant } from "./tool-policy.js";
import { TurnBudget, type TurnBudgetOptions } from "./turn-budget.js";
import { publishWikiChanges } from "./wiki-writeback.js";

export interface KnowledgeSessionOptions {
	readonly sessionId: string;
	readonly knowledgeSpaceId: string;
	readonly corpusRoot: string;
	readonly corpusRevision: string;
	readonly wikiStore: GitWikiStore;
	readonly wikiIndex: WikiIndex;
	readonly gateway: ModelGateway;
	readonly budget?: TurnBudgetOptions;
	readonly agentDir?: string;
	readonly onEvent: (event: WikiRunEvent) => void;
	readonly now?: () => string;
}

function isolatedAgentDir(): string {
	return path.join(tmpdir(), "wiki-platform-agent");
}

export class ToolSurfaceViolation extends Error {
	constructor(actual: readonly string[]) {
		super(
			`The agent session exposes tools [${actual.join(", ")}] but the platform permits only [${KNOWLEDGE_TOOL_NAMES.join(", ")}]. ` +
				"Refusing to serve a session that can reach an unmounted capability.",
		);
		this.name = "ToolSurfaceViolation";
	}
}

/**
 * Hosts one Pi session over a package-owned virtual repository.
 *
 * Pi's real filesystem tools stay disabled. The familiar bash/read/write/edit
 * names are registered by the Domain Pack and operate only on the VFS.
 */
export class KnowledgeSessionRuntime {
	private readonly options: KnowledgeSessionOptions;
	private readonly budget: TurnBudget;
	private session: Awaited<ReturnType<typeof createAgentSession>>["session"] | undefined;
	private unsubscribe: (() => void) | undefined;
	private normalizer: EventNormalizer | undefined;
	private vfs: WikiVfs | undefined;

	constructor(options: KnowledgeSessionOptions) {
		this.options = options;
		this.budget = new TurnBudget(options.budget);
	}

	get activeToolNames(): string[] {
		return this.session?.getActiveToolNames() ?? [];
	}

	async start(): Promise<void> {
		this.vfs = await createWikiVfs({
			corpusRoot: this.options.corpusRoot,
			wikiRoot: this.options.wikiStore.root,
		});
		const agentDir = this.options.agentDir ?? isolatedAgentDir();
		mkdirSync(agentDir, { recursive: true });
		const resourceLoader = new DefaultResourceLoader({
			cwd: process.cwd(),
			agentDir,
			noExtensions: true,
			noSkills: true,
			extensionFactories: [createMcuDspExtensionFactory({ vfs: this.vfs })],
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
		this.installOutputAccountant();
	}

	assertToolSurface(): void {
		const actual = [...this.activeToolNames].sort();
		const expected = [...KNOWLEDGE_TOOL_NAMES].sort();
		if (actual.join(",") !== expected.join(",")) {
			throw new ToolSurfaceViolation(actual);
		}
	}

	private installOutputAccountant(): void {
		const session = this.requireSession();
		const agent = session.agent as unknown as Record<string, unknown>;
		const piAfterToolCall = agent.afterToolCall as
			| ((context: unknown, result?: unknown) => Promise<unknown>)
			| undefined;
		const accountant = createOutputAccountant({ budget: this.budget });
		agent.afterToolCall = async (context: never, result?: never) => {
			const overBudget = await accountant(context, result ?? {});
			if (overBudget) {
				return overBudget;
			}
			return piAfterToolCall ? piAfterToolCall(context, result) : undefined;
		};
	}

	async prompt(
		runId: string,
		text: string,
	): Promise<{ outcome: "completed" | "aborted" | "error" | "budget_exceeded"; filesRead: string[] }> {
		const session = this.requireSession();
		const vfs = this.requireVfs();
		this.budget.begin();
		vfs.startObserving();
		this.normalizer = new EventNormalizer({
			runId,
			sessionId: this.options.sessionId,
			now: this.options.now ?? nowIso,
		});

		this.emit(this.normalizer.runStart());
		this.unsubscribe?.();
		this.unsubscribe = session.subscribe((event) => {
			if (event.type === "tool_execution_start") {
				this.budget.consumeToolCall();
			}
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
			const observations = vfs.stopObserving();
			await publishWikiChanges({
				vfs,
				observations,
				wikiStore: this.options.wikiStore,
				wikiIndex: this.options.wikiIndex,
				corpusRevision: this.options.corpusRevision,
				now: this.options.now,
			});
			const outcome = this.requireNormalizer().hadProviderError
				? "error"
				: this.budget.outputExhausted()
					? "budget_exceeded"
					: this.budget.expired()
						? "aborted"
						: "completed";
			this.emit(this.requireNormalizer().runEnd(outcome, this.usage()));
			return { outcome, filesRead: observations.readFiles };
		} catch (error) {
			vfs.stopObserving();
			this.emit(
				this.requireNormalizer().runError({
					code: "INVALID_REQUEST",
					message: error instanceof Error ? error.message : String(error),
				}),
			);
			this.emit(this.requireNormalizer().runEnd("error", this.usage()));
			return { outcome: "error", filesRead: [] };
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
		this.vfs = undefined;
	}

	private usage(): RunUsage {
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

	private requireVfs(): WikiVfs {
		if (!this.vfs) {
			throw new Error("KnowledgeSessionRuntime.start() must be awaited before use");
		}
		return this.vfs;
	}

	private requireNormalizer(): EventNormalizer {
		if (!this.normalizer) {
			throw new Error("No run is in progress");
		}
		return this.normalizer;
	}
}
