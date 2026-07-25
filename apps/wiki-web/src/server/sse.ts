import type { ServerResponse } from "node:http";
import {
	formatSseComment,
	formatSseEvent,
	parseLastEventId,
	SSE_HEARTBEAT_INTERVAL_MS,
	SSE_RESPONSE_HEADERS,
	type WikiRunEvent,
} from "@wiki-platform/contracts";

export interface SseStreamOptions {
	readonly response: ServerResponse;
	/** `Last-Event-ID` header, or the `lastEventId` query parameter. */
	readonly lastEventIdHeader?: string | string[];
	/** Events already persisted for this run, used to replay after a reconnect. */
	readonly replay: readonly WikiRunEvent[];
	readonly heartbeatMs?: number;
}

/**
 * One Server-Sent Events stream for one Agent run.
 *
 * SSE rather than a WebSocket because the traffic is one-way — the browser sends
 * prompts over POST — and because a reconnecting SSE client resumes exactly, via
 * `Last-Event-ID`, without the platform having to invent a resume protocol.
 *
 * Resumption is exact rather than best-effort: every event carries a per-run
 * monotonic sequence number, and reconnecting replays strictly greater ones from
 * the durable log. No gaps, no duplicates.
 */
export class SseStream {
	private readonly response: ServerResponse;
	private readonly heartbeat: NodeJS.Timeout;
	private highestSeq: number;
	private closed = false;

	constructor(options: SseStreamOptions) {
		this.response = options.response;
		const resumeAfter = parseLastEventId(options.lastEventIdHeader);
		this.highestSeq = resumeAfter;

		this.response.writeHead(200, { ...SSE_RESPONSE_HEADERS });
		// A comment before anything else flushes headers through proxies that would
		// otherwise buffer until the first byte of a real event.
		this.response.write(formatSseComment("stream open"));

		for (const event of options.replay) {
			if (event.seq > resumeAfter) {
				this.write(event);
			}
		}

		this.heartbeat = setInterval(() => {
			if (!this.closed) {
				this.response.write(formatSseComment("heartbeat"));
			}
		}, options.heartbeatMs ?? SSE_HEARTBEAT_INTERVAL_MS);
		this.heartbeat.unref?.();

		this.response.on("close", () => this.close());
	}

	/** Sends an event, skipping anything the client has already seen. */
	write(event: WikiRunEvent): void {
		if (this.closed || event.seq <= this.highestSeq) {
			return;
		}
		this.highestSeq = event.seq;
		this.response.write(formatSseEvent(event));
	}

	get lastSentSeq(): number {
		return this.highestSeq;
	}

	get isClosed(): boolean {
		return this.closed;
	}

	close(): void {
		if (this.closed) {
			return;
		}
		this.closed = true;
		clearInterval(this.heartbeat);
		this.response.end();
	}
}

/**
 * Fan-out of run events to the browsers watching a run.
 *
 * A run is written to the durable log first and broadcast second, so a client that
 * connects mid-run replays from the log and then joins the live stream at exactly
 * the right sequence number.
 */
export class RunEventBus {
	private readonly subscribers = new Map<string, Set<(event: WikiRunEvent) => void>>();

	subscribe(runId: string, listener: (event: WikiRunEvent) => void): () => void {
		const existing = this.subscribers.get(runId) ?? new Set();
		existing.add(listener);
		this.subscribers.set(runId, existing);
		return () => {
			existing.delete(listener);
			if (existing.size === 0) {
				this.subscribers.delete(runId);
			}
		};
	}

	publish(event: WikiRunEvent): void {
		for (const listener of this.subscribers.get(event.runId) ?? []) {
			listener(event);
		}
	}

	/** Signals that a run produced its last event, so watchers can close. */
	closeRun(runId: string): void {
		this.subscribers.delete(runId);
	}

	subscriberCount(runId: string): number {
		return this.subscribers.get(runId)?.size ?? 0;
	}
}
