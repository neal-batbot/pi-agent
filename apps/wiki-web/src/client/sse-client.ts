import { isWikiRunEvent, type WikiRunEvent } from "@wiki-platform/contracts";

export interface RunStreamOptions {
	readonly runId: string;
	/** Builds the URL, given the last sequence number the client applied. */
	readonly urlFor: (runId: string, lastEventId: number) => string;
	readonly onEvent: (event: WikiRunEvent) => void;
	readonly onClose?: (reason: "completed" | "aborted" | "failed") => void;
	/** Injected in tests. */
	readonly eventSourceFactory?: (url: string) => EventSource;
	readonly maxReconnects?: number;
}

const RECONNECT_DELAYS_MS = [250, 500, 1000, 2000, 4000];

/**
 * Follows one Agent run over SSE, reconnecting where it left off.
 *
 * `EventSource` reconnects on its own but re-sends `Last-Event-ID` only for the
 * connection it opened; a URL rebuilt from the highest sequence number the client
 * actually *applied* is stricter, and it also survives the tab being suspended.
 * Combined with the server replaying strictly greater sequence numbers, a
 * reconnect produces no gap and no duplicate.
 */
export class RunStream {
	private source: EventSource | undefined;
	private lastEventId = -1;
	private reconnects = 0;
	private stopped = false;

	constructor(private readonly options: RunStreamOptions) {
		this.open();
	}

	get lastSeq(): number {
		return this.lastEventId;
	}

	close(): void {
		this.stopped = true;
		this.source?.close();
		this.source = undefined;
	}

	private open(): void {
		if (this.stopped) {
			return;
		}
		const factory = this.options.eventSourceFactory ?? ((url: string) => new EventSource(url));
		const source = factory(this.options.urlFor(this.options.runId, this.lastEventId));
		this.source = source;

		source.onmessage = (message: MessageEvent<string>) => this.handle(message);
		// Named events need explicit listeners; `onmessage` only sees unnamed ones.
		for (const type of [
			"run_start",
			"queue_update",
			"target_resolution",
			"text_delta",
			"message_end",
			"tool_start",
			"tool_end",
			"citation",
			"unresolved",
			"run_error",
			"run_end",
		]) {
			source.addEventListener(type, (message) => this.handle(message as MessageEvent<string>));
		}

		source.onerror = () => {
			if (this.stopped) {
				return;
			}
			source.close();
			const attempt = this.reconnects++;
			if (attempt >= (this.options.maxReconnects ?? RECONNECT_DELAYS_MS.length)) {
				this.stopped = true;
				this.options.onClose?.("failed");
				return;
			}
			setTimeout(() => this.open(), RECONNECT_DELAYS_MS[Math.min(attempt, RECONNECT_DELAYS_MS.length - 1)]);
		};
	}

	private handle(message: MessageEvent<string>): void {
		let parsed: unknown;
		try {
			parsed = JSON.parse(message.data);
		} catch {
			return;
		}
		if (!isWikiRunEvent(parsed)) {
			return;
		}
		if (parsed.seq <= this.lastEventId) {
			return;
		}

		this.lastEventId = parsed.seq;
		this.reconnects = 0;
		this.options.onEvent(parsed);

		if (parsed.type === "run_end") {
			this.close();
			this.options.onClose?.(parsed.outcome === "aborted" ? "aborted" : "completed");
		}
	}
}
