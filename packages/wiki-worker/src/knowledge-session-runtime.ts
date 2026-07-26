import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
import { installAfterToolCall } from "./pi-session-adapter.js";
import { createOutputAccountant } from "./tool-policy.js";
import { TurnBudget, type TurnBudgetOptions } from "./turn-budget.js";
import { type CollectedWikiChanges, collectWikiChanges, EMPTY_WIKI_CHANGES } from "./wiki-writeback.js";

export interface KnowledgeSessionOptions {
	readonly sessionId: string;
	readonly knowledgeSpaceId: string;
	readonly corpusRoot: string;
	readonly corpusRevision: string;
	readonly wikiStore: GitWikiStore;
	readonly wikiIndex: WikiIndex;
	readonly gateway: ModelGateway;
	/** Selected model for this turn; the gateway's default when absent. */
	readonly modelId?: string;
	/** User-attached files, mounted read-only at /uploads for the turn. */
	readonly uploads?: readonly { filename: string; content: string }[];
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
	private uploadsDir: string | undefined;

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
			uploadsRoot: this.materializeUploads(),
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
			this.options.modelId ?? this.options.gateway.modelId,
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
		const accountant = createOutputAccountant({ budget: this.budget });
		// The executed tool result lives on `context.result`; the adapter owns the
		// knowledge of Pi's hook shape and turns any upgrade drift into a type error.
		installAfterToolCall(session.agent, (context) => accountant(context, context.result ?? {}));
	}

	async prompt(
		runId: string,
		text: string,
	): Promise<{
		outcome: "completed" | "aborted" | "error" | "budget_exceeded";
		filesRead: string[];
		wikiChanges: CollectedWikiChanges;
	}> {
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
			// Validation happens here, while the VFS is alive, so a malformed draft
			// still fails the run. The git commit is the caller's to schedule — it is
			// serialized platform-wide and has no business inside the turn.
			const wikiChanges = await collectWikiChanges({
				vfs,
				observations,
				wikiStore: this.options.wikiStore,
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
			return { outcome, filesRead: observations.readFiles, wikiChanges };
		} catch (error) {
			vfs.stopObserving();
			this.emit(
				this.requireNormalizer().runError({
					code: "INVALID_REQUEST",
					message: error instanceof Error ? error.message : String(error),
				}),
			);
			this.emit(this.requireNormalizer().runEnd("error", this.usage()));
			return { outcome: "error", filesRead: [], wikiChanges: EMPTY_WIKI_CHANGES };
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
		if (this.uploadsDir) {
			rmSync(this.uploadsDir, { recursive: true, force: true });
			this.uploadsDir = undefined;
		}
	}

	/**
	 * Writes the turn's attachments into a private directory the VFS mounts
	 * read-only at /uploads. Filenames were sanitized at upload; basename() here
	 * is the second lock on the same door.
	 */
	private materializeUploads(): string | undefined {
		const uploads = this.options.uploads ?? [];
		if (uploads.length === 0) {
			return undefined;
		}
		const dir = mkdtempSync(path.join(tmpdir(), "wiki-uploads-"));
		for (const upload of uploads) {
			writeFileSync(path.join(dir, path.basename(upload.filename)), upload.content, "utf8");
		}
		this.uploadsDir = dir;
		return dir;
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
