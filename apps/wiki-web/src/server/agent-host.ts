import type { RunOutcome, RunUsage, WikiRunEvent } from "@wiki-platform/contracts";
import { EMPTY_RUN_USAGE, nowIso } from "@wiki-platform/contracts";
import type { GitWikiStore, WikiIndex } from "@wiki-platform/pages";
import {
	type CollectedWikiChanges,
	commitWikiChanges,
	composePromptWithHistory,
	KnowledgeSessionRuntime,
	type ModelGateway,
} from "@wiki-platform/worker";
import { logEvent } from "./log.js";
import type { RunEventBus } from "./sse.js";
import type { PlatformStore } from "./store.js";

export interface AgentHostOptions {
	readonly store: PlatformStore;
	readonly bus: RunEventBus;
	readonly gateway: ModelGateway;
	readonly corpusRoot: string;
	readonly corpusRevision: string;
	readonly wikiStore: GitWikiStore;
	readonly wikiIndex: WikiIndex;
	readonly knowledgeSpaceId: string;
	/**
	 * "required" files the Agent's Wiki edits as proposals for human review;
	 * "direct" commits them straight to the published Wiki.
	 */
	readonly reviewMode: "direct" | "required";
	readonly packId: string;
	readonly packVersion: string;
	/** Simultaneously running turns. Six is the design's launch safeguard. */
	readonly maxConcurrentRuns?: number;
}

export interface AdmitInput {
	readonly sessionId: string;
	readonly userId: string;
	/** From the user's quota; how many turns this user may run at once. */
	readonly userConcurrentLimit: number;
}

export interface RunInput {
	readonly runId: string;
	readonly sessionId: string;
	readonly userId: string;
	/** The stored message carrying this prompt, excluded from injected history. */
	readonly userMessageId: string;
	readonly prompt: string;
	/** The user's selected model; the gateway default when absent. */
	readonly modelId?: string;
}

/**
 * What the routes need from the Agent layer.
 *
 * Narrower than {@link AgentHost} on purpose: routing decides admission and
 * hands work off, and should not be able to reach into runtime internals. It also
 * lets route tests substitute a recorder instead of booting a real Pi session.
 */
export interface RunMetrics {
	readonly startedTotal: number;
	readonly finishedTotal: number;
	readonly failedTotal: number;
}

export interface AgentRunner {
	readonly runningCount: number;
	readonly capacity: number;
	readonly metrics: RunMetrics;
	isSessionBusy(sessionId: string): boolean;
	admit(input: AdmitInput): void;
	run(input: RunInput): Promise<void>;
	abort(runId: string): Promise<boolean>;
}

export class QueueFullError extends Error {
	constructor(limit: number) {
		super(`平台已达到 ${limit} 个并发调查的上限，请稍后再试。`);
		this.name = "QueueFullError";
	}
}

export class SessionBusyError extends Error {
	constructor() {
		super("这个会话已有一轮回答在进行。");
		this.name = "SessionBusyError";
	}
}

export class UserBusyError extends Error {
	constructor(limit: number) {
		super(`你已有 ${limit} 轮回答在进行，请等当前回答完成后再提问。`);
		this.name = "UserBusyError";
	}
}

/**
 * Owns the Pi runtimes and the admission rules around them.
 *
 * Two limits, for two different reasons. One run per session, because a second
 * concurrent turn in the same conversation would interleave two answers into one
 * transcript. A platform-wide cap, because six Agents is what the target host was
 * sized for — a hundred registered users is not a hundred running Agents, and the
 * cap is what keeps that true.
 *
 * Events are persisted before they are broadcast. That ordering is what makes SSE
 * resumption exact: a client that reconnects reads the durable log and then joins
 * the live stream, with no window where an event existed only in memory.
 */
export class AgentHost implements AgentRunner {
	private readonly options: AgentHostOptions;
	private readonly maxConcurrentRuns: number;
	private readonly active = new Map<string, { sessionId: string; userId: string; runtime: KnowledgeSessionRuntime }>();
	/** Runs whose durable log rejected a write; they must not finish as successes. */
	private readonly persistFailures = new Set<string>();
	private stats: RunMetrics = { startedTotal: 0, finishedTotal: 0, failedTotal: 0 };

	constructor(options: AgentHostOptions) {
		this.options = options;
		this.maxConcurrentRuns = options.maxConcurrentRuns ?? 6;
	}

	get runningCount(): number {
		return this.active.size;
	}

	get capacity(): number {
		return this.maxConcurrentRuns;
	}

	get metrics(): RunMetrics {
		return this.stats;
	}

	isSessionBusy(sessionId: string): boolean {
		return [...this.active.values()].some((run) => run.sessionId === sessionId);
	}

	/**
	 * Throws rather than queueing: Phase 1 has no persistent queue, so a refusal is
	 * honest. The per-user limit is what keeps one user from occupying the whole
	 * platform cap with six parallel sessions.
	 */
	admit(input: AdmitInput): void {
		checkAdmission([...this.active.values()], input, this.maxConcurrentRuns);
	}

	/**
	 * Runs one turn to completion. The HTTP request that triggered it has already
	 * returned; the browser follows along over SSE.
	 */
	async run(input: RunInput): Promise<void> {
		const { store, bus } = this.options;

		// Loaded before the runtime exists: the attachments become a VFS mount and
		// must be known at construction time.
		const [history, attachments] = await Promise.all([
			store
				.listMessages(input.sessionId)
				.then((messages) =>
					messages
						.filter((message) => message.id !== input.userMessageId)
						.map((message) => ({ role: message.role, content: message.content })),
				),
			store.getAttachmentContents(input.sessionId),
		]);

		const runtime = new KnowledgeSessionRuntime({
			sessionId: input.sessionId,
			knowledgeSpaceId: this.options.knowledgeSpaceId,
			corpusRoot: this.options.corpusRoot,
			corpusRevision: this.options.corpusRevision,
			wikiStore: this.options.wikiStore,
			wikiIndex: this.options.wikiIndex,
			gateway: this.options.gateway,
			modelId: input.modelId,
			uploads: attachments,
			onEvent: (event) => {
				void this.persistAndPublish(event);
			},
		});

		this.active.set(input.runId, { sessionId: input.sessionId, userId: input.userId, runtime });

		try {
			await runtime.start();
			await store.markRunStarted(input.runId);
			this.stats = { ...this.stats, startedTotal: this.stats.startedTotal + 1 };
			logEvent("run_started", {
				runId: input.runId,
				sessionId: input.sessionId,
				userId: input.userId,
				modelId: input.modelId ?? "default",
				attachments: attachments.length,
			});
			// Earlier turns give follow-up questions their context; the char budget in
			// the composer keeps a long session from doubling every answer's input.
			const prompt = composePromptWithHistory(history, input.prompt) + attachmentsNote(attachments);
			const result = await runtime.prompt(input.runId, prompt);

			if (this.persistFailures.has(input.runId)) {
				// The durable log is the source of the stored answer and of SSE replay.
				// A gap in it means both would silently lose content, so the run fails
				// loudly instead of completing with a corrupted transcript.
				throw new Error("事件日志写入失败，这一轮的记录不完整。");
			}

			const events = await store.listRunEvents(input.runId);
			const answer = collectAnswerText(events);
			if (answer.length > 0) {
				await store.appendMessage(input.sessionId, "assistant", answer, input.runId);
			}

			const outcome: RunOutcome = toRunOutcome(result.outcome);
			const usage = usageFrom(events);
			await store.finishRun(input.runId, outcome, usage);
			if (answer.length > 0) {
				// The stored message now owns the answer; the delta rows are a second
				// copy that only grows the event table.
				await store.compactRunEvents(input.runId);
			}
			this.stats = { ...this.stats, finishedTotal: this.stats.finishedTotal + 1 };
			logEvent("run_finished", { runId: input.runId, sessionId: input.sessionId, outcome, ...usage });
			this.scheduleWikiCommit(input.runId, result.wikiChanges);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			this.stats = { ...this.stats, failedTotal: this.stats.failedTotal + 1 };
			logEvent("run_failed", { runId: input.runId, sessionId: input.sessionId, message });
			const at = nowIso();
			const seq = await store.nextRunEventSeq(input.runId);
			await this.persistAndPublish({
				type: "run_error",
				runId: input.runId,
				seq,
				error: { code: "INVALID_REQUEST", message },
				at,
			});
			await this.persistAndPublish({
				type: "run_end",
				runId: input.runId,
				seq: seq + 1,
				outcome: "error",
				usage: EMPTY_RUN_USAGE,
				at,
			});
			await store.finishRun(input.runId, "error", EMPTY_RUN_USAGE, { code: "INTERNAL", message });
		} finally {
			this.active.delete(input.runId);
			this.persistFailures.delete(input.runId);
			runtime.dispose();
			bus.closeRun(input.runId);
		}
	}

	/**
	 * Handles the turn's Wiki edits off the run's critical path.
	 *
	 * Drafts were validated inside the turn; what remains is either the git
	 * commit (direct mode, serialized platform-wide) or filing a proposal for
	 * human review (required mode). A failure cannot be surfaced into the
	 * already-finished run, so it is logged with the page ids — the draft
	 * content is reproducible from the transcript.
	 */
	private scheduleWikiCommit(runId: string, changes: CollectedWikiChanges): void {
		if (changes.drafts.length === 0 && changes.deletedPageIds.length === 0) {
			return;
		}
		void dispatchWikiChanges(
			{
				mode: this.options.reviewMode,
				store: this.options.store,
				wikiStore: this.options.wikiStore,
				wikiIndex: this.options.wikiIndex,
				corpusRevision: this.options.corpusRevision,
				packId: this.options.packId,
				packVersion: this.options.packVersion,
			},
			runId,
			changes,
		)
			.then((result) =>
				logEvent(result.action === "proposed" ? "wiki_proposal_created" : "wiki_writeback_committed", {
					runId,
					pages: changes.drafts.map((draft) => draft.pageId),
					deleted: changes.deletedPageIds,
					proposalId: result.proposalId,
				}),
			)
			.catch((error) =>
				logEvent("wiki_writeback_failed", {
					runId,
					pages: changes.drafts.map((draft) => draft.pageId),
					message: error instanceof Error ? error.message : String(error),
				}),
			);
	}

	async abort(runId: string): Promise<boolean> {
		const run = this.active.get(runId);
		if (!run) {
			return false;
		}
		await run.runtime.abort();
		return true;
	}

	private async persistAndPublish(event: WikiRunEvent): Promise<void> {
		const result = await persistRunEvent(this.options.store, event);

		if (result === "failed") {
			// Persist-before-publish is the contract that makes SSE replay exact and
			// the stored answer complete. A genuine log-write failure (disk full, lock
			// timeout) breaks that contract, so the run is aborted rather than allowed
			// to stream content that will never be on disk.
			logEvent("run_event_persist_failed", { runId: event.runId, seq: event.seq, type: event.type });
			this.persistFailures.add(event.runId);
			void this.active.get(event.runId)?.runtime.abort();
			return;
		}

		// A duplicate sequence number means the event was already logged; the log
		// still has the authoritative copy, so publishing remains safe.
		this.options.bus.publish(event);
	}
}

/** The admission rules, kept pure so the ordering of refusals is testable. */
export function checkAdmission(
	activeRuns: readonly { sessionId: string; userId: string }[],
	candidate: AdmitInput,
	capacity: number,
): void {
	if (activeRuns.some((run) => run.sessionId === candidate.sessionId)) {
		throw new SessionBusyError();
	}
	const runningForUser = activeRuns.filter((run) => run.userId === candidate.userId).length;
	if (runningForUser >= candidate.userConcurrentLimit) {
		throw new UserBusyError(candidate.userConcurrentLimit);
	}
	if (activeRuns.length >= capacity) {
		throw new QueueFullError(capacity);
	}
}

export type PersistResult = "persisted" | "duplicate" | "failed";

/** Appends to the durable log, distinguishing a replayed duplicate from a real failure. */
export async function persistRunEvent(
	store: Pick<PlatformStore, "appendRunEvent">,
	event: WikiRunEvent,
): Promise<PersistResult> {
	try {
		await store.appendRunEvent(event);
		return "persisted";
	} catch (error) {
		return isDuplicateEventError(error) ? "duplicate" : "failed";
	}
}

/** SQLite reports `UNIQUE constraint failed`; PostgreSQL will report code 23505. */
function isDuplicateEventError(error: unknown): boolean {
	if (!(error instanceof Error)) {
		return false;
	}
	if (/UNIQUE constraint/i.test(error.message)) {
		return true;
	}
	const cause = error.cause;
	return (
		typeof cause === "object" && cause !== null && "code" in cause && (cause as { code?: unknown }).code === "23505"
	);
}

export interface WikiDispatchContext {
	readonly mode: "direct" | "required";
	readonly store: Pick<PlatformStore, "createWikiProposal">;
	readonly wikiStore: GitWikiStore;
	readonly wikiIndex: WikiIndex;
	readonly corpusRevision: string;
	readonly packId: string;
	readonly packVersion: string;
}

export interface WikiDispatchResult {
	readonly action: "committed" | "proposed";
	readonly proposalId?: string;
	readonly committedPageIds?: readonly string[];
}

/**
 * Routes a run's validated Wiki changes to their destination: straight into
 * the published Wiki in direct mode, or into the review queue in required
 * mode. The previous published body of each touched page is captured with the
 * proposal so a reviewer sees what an approval would replace.
 */
export async function dispatchWikiChanges(
	context: WikiDispatchContext,
	runId: string,
	changes: CollectedWikiChanges,
): Promise<WikiDispatchResult> {
	if (context.mode === "direct") {
		const result = await commitWikiChanges({
			changes,
			wikiStore: context.wikiStore,
			wikiIndex: context.wikiIndex,
			corpusRevision: context.corpusRevision,
		});
		return { action: "committed", committedPageIds: result.committedPageIds };
	}

	const touchedPageIds = [...changes.drafts.map((draft) => draft.pageId), ...changes.deletedPageIds];
	const previousBodies = new Map<string, string | null>();
	for (const pageId of touchedPageIds) {
		previousBodies.set(pageId, await previousBodyOf(context.wikiStore, pageId));
	}

	const proposalId = await context.store.createWikiProposal({
		title: proposalTitle(changes),
		rationale: `run ${runId}`,
		packId: context.packId,
		packVersion: context.packVersion,
		corpusRevision: context.corpusRevision,
		baseWikiRevision: context.wikiIndex.revision ?? "",
		drafts: changes.drafts,
		deletedPageIds: changes.deletedPageIds,
		previousBodies,
	});
	return { action: "proposed", proposalId };
}

async function previousBodyOf(wikiStore: GitWikiStore, pageId: string): Promise<string | null> {
	try {
		return (await wikiStore.readPage(pageId)).body;
	} catch {
		return null;
	}
}

function proposalTitle(changes: CollectedWikiChanges): string {
	const first = changes.drafts[0]?.title ?? changes.deletedPageIds[0] ?? "Wiki 变更";
	const total = changes.drafts.length + changes.deletedPageIds.length;
	return total > 1 ? `${first} 等 ${total} 页变更` : first;
}

/** Tells the Agent where the user's attached files are mounted. */
export function attachmentsNote(attachments: readonly { filename: string }[]): string {
	if (attachments.length === 0) {
		return "";
	}
	const listed = attachments.map((attachment) => `- /uploads/${attachment.filename}`).join("\n");
	return `\n\n[会话附件] 用户上传了 ${attachments.length} 个文件，已挂载在 /uploads/（只读）：\n${listed}\n如与问题相关，请先读取相关附件，再决定是否继续调查语料。`;
}

/** Reassembles the assistant's visible answer from the persisted deltas. */
export function collectAnswerText(events: readonly WikiRunEvent[]): string {
	return events
		.filter((event) => event.type === "text_delta")
		.map((event) => (event.type === "text_delta" ? event.delta : ""))
		.join("");
}

export function usageFrom(events: readonly WikiRunEvent[]): RunUsage {
	const end = [...events].reverse().find((event) => event.type === "run_end");
	return end?.type === "run_end" ? end.usage : EMPTY_RUN_USAGE;
}

function toRunOutcome(outcome: "completed" | "aborted" | "error" | "budget_exceeded"): RunOutcome {
	return outcome;
}
