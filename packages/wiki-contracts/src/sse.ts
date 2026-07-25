import { isWikiRunEvent, type WikiRunEvent } from "./run-events.js";

/** Comment line the server emits periodically so proxies do not close an idle stream. */
export const SSE_HEARTBEAT_COMMENT = ": heartbeat";

export const SSE_HEARTBEAT_INTERVAL_MS = 15_000;

/**
 * Serializes one run event as an SSE frame.
 *
 * `id:` carries the monotonic sequence number, which is what makes
 * `Last-Event-ID` resumption exact: the server replays strictly greater seqs.
 * Data is emitted as a single line because `JSON.stringify` never produces a raw
 * newline, so no multi-line `data:` folding is needed.
 */
export function formatSseEvent(event: WikiRunEvent): string {
	return `id: ${event.seq}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

export function formatSseComment(comment: string): string {
	return `: ${comment}\n\n`;
}

/**
 * Parses a `Last-Event-ID` header into the sequence number to resume after.
 * Anything malformed means "replay from the beginning" rather than an error —
 * a truncated reconnect must never lose the transcript.
 */
export function parseLastEventId(header: string | string[] | undefined): number {
	const raw = Array.isArray(header) ? header[0] : header;
	if (typeof raw !== "string") {
		return -1;
	}
	const parsed = Number.parseInt(raw.trim(), 10);
	return Number.isInteger(parsed) && parsed >= 0 ? parsed : -1;
}

export function decodeSseData(data: string): WikiRunEvent | undefined {
	try {
		const parsed: unknown = JSON.parse(data);
		return isWikiRunEvent(parsed) ? parsed : undefined;
	} catch {
		return undefined;
	}
}

export const SSE_RESPONSE_HEADERS: Readonly<Record<string, string>> = {
	"content-type": "text/event-stream; charset=utf-8",
	"cache-control": "no-cache, no-transform",
	connection: "keep-alive",
	"x-accel-buffering": "no",
};
