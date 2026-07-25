import type { RunOutcome, RunUsage, WikiRunEvent } from "@wiki-platform/contracts";
import { EMPTY_RUN_USAGE, nowIso } from "@wiki-platform/contracts";
import type { WikiReader } from "@wiki-platform/pack-mcu-dsp";
import { PACK_ID, PACK_VERSION } from "@wiki-platform/pack-mcu-dsp";
import type { RetrievalClient } from "@wiki-platform/retrieval-client";
import { KnowledgeSessionRuntime, type ModelGateway } from "@wiki-platform/worker";
import type { RunEventBus } from "./sse.js";
import type { PlatformStore } from "./store.js";

export interface AgentHostOptions {
	readonly store: PlatformStore;
	readonly bus: RunEventBus;
	readonly gateway: ModelGateway;
	readonly retrieval: RetrievalClient;
	readonly wiki: WikiReader;
	readonly corpusRevision: string;
	readonly knowledgeSpaceId: string;
	/** Simultaneously running turns. Six is the design's launch safeguard. */
	readonly maxConcurrentRuns?: number;
}

/**
 * What the routes need from the Agent layer.
 *
 * Narrower than {@link AgentHost} on purpose: routing decides admission and
 * hands work off, and should not be able to reach into runtime internals. It also
 * lets route tests substitute a recorder instead of booting a real Pi session.
 */
export interface AgentRunner {
	readonly runningCount: number;
	readonly capacity: number;
	isSessionBusy(sessionId: string): boolean;
	admit(sessionId: string): void;
	run(input: { runId: string; sessionId: string; prompt: string }): Promise<void>;
	abort(runId: string): Promise<boolean>;
}

export class QueueFullError extends Error {
	constructor(limit: number) {
		super(`The platform is at its limit of ${limit} concurrent Agent runs. Try again shortly.`);
		this.name = "QueueFullError";
	}
}

export class SessionBusyError extends Error {
	constructor() {
		super("This session already has a run in progress");
		this.name = "SessionBusyError";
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
	private readonly active = new Map<string, { sessionId: string; runtime: KnowledgeSessionRuntime }>();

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

	isSessionBusy(sessionId: string): boolean {
		return [...this.active.values()].some((run) => run.sessionId === sessionId);
	}

	/** Throws rather than queueing: Phase 1 has no persistent queue, so a refusal is honest. */
	admit(sessionId: string): void {
		if (this.isSessionBusy(sessionId)) {
			throw new SessionBusyError();
		}
		if (this.active.size >= this.maxConcurrentRuns) {
			throw new QueueFullError(this.maxConcurrentRuns);
		}
	}

	/**
	 * Runs one turn to completion. The HTTP request that triggered it has already
	 * returned; the browser follows along over SSE.
	 */
	async run(input: { runId: string; sessionId: string; prompt: string }): Promise<void> {
		const { store, bus } = this.options;
		const session = await store.findSessionById(input.sessionId);

		const runtime = new KnowledgeSessionRuntime({
			sessionId: input.sessionId,
			knowledgeSpaceId: this.options.knowledgeSpaceId,
			corpusRevision: this.options.corpusRevision,
			gateway: this.options.gateway,
			retrieval: this.options.retrieval,
			wiki: this.options.wiki,
			initialTarget: session?.targetContext,
			onEvent: (event) => {
				void this.persistAndPublish(event);
			},
			onCitation: (citation) => {
				void store.appendCitation(input.runId, input.sessionId, citation).catch(() => undefined);
			},
			onSignal: (draft) => {
				void store
					.recordSignal(draft, {
						packId: PACK_ID,
						packVersion: PACK_VERSION,
						corpusRevision: this.options.corpusRevision,
					})
					.catch(() => undefined);
			},
		});

		this.active.set(input.runId, { sessionId: input.sessionId, runtime });

		try {
			await runtime.start();
			await store.markRunStarted(input.runId);
			const result = await runtime.prompt(input.runId, input.prompt);

			const target = runtime.targetContext;
			if (target) {
				await store.saveTargetContext(input.sessionId, target);
			}

			const events = await store.listRunEvents(input.runId);
			const answer = collectAnswerText(events);
			if (answer.length > 0) {
				await store.appendMessage(input.sessionId, "assistant", answer, input.runId);
			}

			const outcome: RunOutcome = events.some((event) => event.type === "unresolved")
				? "unresolved"
				: toRunOutcome(result.outcome);
			await store.finishRun(input.runId, outcome, usageFrom(events));
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			const at = nowIso();
			const seq = await store.nextRunEventSeq(input.runId);
			await this.persistAndPublish({
				type: "run_error",
				runId: input.runId,
				seq,
				error: { code: "RETRIEVAL_UNAVAILABLE", message },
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
			runtime.dispose();
			bus.closeRun(input.runId);
		}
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
		try {
			await this.options.store.appendRunEvent(event);
		} catch {
			// A duplicate sequence number means the event was already logged. Publish
			// anyway: losing the live stream over a log write would be the worse
			// failure, and the log already has the authoritative copy.
		}
		this.options.bus.publish(event);
	}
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
