import type { RunOutcome, RunUsage, ToolError, WikiRunEvent } from "@wiki-platform/contracts";
import { EMPTY_RUN_USAGE } from "@wiki-platform/contracts";

export interface NormalizerOptions {
	readonly runId: string;
	readonly sessionId: string;
	readonly now: () => string;
}

/**
 * Projects Pi's session events onto the platform's run-event contract.
 *
 * Pi emits more than the platform is allowed to keep. Hidden model reasoning in
 * particular must never reach the database or the browser — the design forbids
 * storing it, and a leak would be invisible until it appeared in someone's
 * transcript. Rather than filtering a blocklist, this normalizer allows only the
 * event shapes it understands, so a new upstream event type is dropped by default.
 *
 * It also owns the monotonic `seq` that makes SSE resumption exact.
 */
export class EventNormalizer {
	private seq = 0;
	private sawProviderError = false;
	private inputTokens = 0;
	private outputTokens = 0;
	private costUsd = 0;
	private readonly runId: string;
	private readonly sessionId: string;
	private readonly now: () => string;

	constructor(options: NormalizerOptions) {
		this.runId = options.runId;
		this.sessionId = options.sessionId;
		this.now = options.now;
	}

	get nextSeq(): number {
		return this.seq;
	}

	runStart(): WikiRunEvent {
		return this.stamp({ type: "run_start", sessionId: this.sessionId });
	}

	queueUpdate(position: number): WikiRunEvent {
		return this.stamp({ type: "queue_update", position });
	}

	runError(error: ToolError): WikiRunEvent {
		return this.stamp({ type: "run_error", error });
	}

	runEnd(outcome: RunOutcome, usage: RunUsage = EMPTY_RUN_USAGE): WikiRunEvent {
		return this.stamp({ type: "run_end", outcome, usage });
	}

	/**
	 * Translates one Pi session event, or returns nothing when the event carries
	 * something the platform does not persist.
	 */
	fromAgentEvent(event: unknown): WikiRunEvent | undefined {
		if (typeof event !== "object" || event === null) {
			return undefined;
		}
		const candidate = event as Record<string, unknown>;

		switch (candidate.type) {
			case "message_update":
				return this.fromMessageUpdate(candidate);
			case "message_end":
				return this.fromMessageEnd(candidate);
			case "tool_execution_start": {
				const tool = asString(candidate.toolName) ?? "";
				const displayInput = displayInputForTool(tool, candidate.args);
				return this.stamp({
					type: "tool_start",
					toolCallId: asString(candidate.toolCallId) ?? "",
					tool,
					argsSummary: tool === "bash" || tool === "read" ? summarizeArgs(candidate.args) : displayInput,
					displayInput,
				});
			}
			case "tool_execution_end": {
				const output = toolOutputPreview(candidate.result);
				return this.stamp({
					type: "tool_end",
					toolCallId: asString(candidate.toolCallId) ?? "",
					tool: asString(candidate.toolName) ?? "",
					ok: candidate.isError !== true,
					durationMs: 0,
					truncated: candidate.truncated === true,
					outputPreview: output.text,
					outputTruncated: output.truncated,
				});
			}
			default:
				// agent_start, turn_start, thinking deltas, compaction, provider
				// internals: nothing the user or the audit log needs.
				return undefined;
		}
	}

	/**
	 * A provider failure does not throw — Pi records it on the assistant message as
	 * `stopReason: "error"` and finishes the turn normally. Left unexamined, the run
	 * would be reported as completed with an empty answer, which is exactly the
	 * shape of failure this platform exists to prevent: a turn that looks fine and
	 * says nothing. So the error is lifted out into a first-class `run_error`.
	 */
	private fromMessageEnd(candidate: Record<string, unknown>): WikiRunEvent | undefined {
		const message = candidate.message;
		if (typeof message === "object" && message !== null) {
			const assistant = message as Record<string, unknown>;
			this.accumulateUsage(assistant.usage);
			if (assistant.stopReason === "error") {
				this.sawProviderError = true;
				return this.stamp({
					type: "run_error",
					error: {
						code: "INVALID_REQUEST",
						message: asString(assistant.errorMessage) ?? "The model provider rejected the request",
					},
				});
			}
		}
		return this.stamp({ type: "message_end", messageId: asString(candidate.messageId) ?? "" });
	}

	/**
	 * Accumulates the provider's own token and cost accounting.
	 *
	 * Read from the assistant message rather than estimated, because these numbers
	 * are what a per-user quota, a platform budget breaker and any downstream
	 * billing integration are enforced against. An estimate would make all three
	 * quietly wrong, and a run billed on a guess is worse than one not billed.
	 * Several messages can end in one turn (tool loops), so they are summed.
	 */
	private accumulateUsage(usage: unknown): void {
		if (typeof usage !== "object" || usage === null) {
			return;
		}
		const reported = usage as Record<string, unknown>;
		this.inputTokens += asNumber(reported.input) + asNumber(reported.cacheRead) + asNumber(reported.cacheWrite);
		this.outputTokens += asNumber(reported.output);
		const cost = reported.cost;
		if (typeof cost === "object" && cost !== null) {
			this.costUsd += asNumber((cost as Record<string, unknown>).total);
		}
	}

	/** Token and cost totals reported by the provider for this run so far. */
	get accumulatedUsage(): { inputTokens: number; outputTokens: number; costUsd: number } {
		return { inputTokens: this.inputTokens, outputTokens: this.outputTokens, costUsd: this.costUsd };
	}

	/** True when this run hit a provider error, so the outcome cannot be "completed". */
	get hadProviderError(): boolean {
		return this.sawProviderError;
	}

	private fromMessageUpdate(candidate: Record<string, unknown>): WikiRunEvent | undefined {
		const inner = candidate.assistantMessageEvent;
		if (typeof inner !== "object" || inner === null) {
			return undefined;
		}
		const message = inner as Record<string, unknown>;
		// Only visible text is forwarded. `thinking_delta` and friends stop here.
		if (message.type !== "text_delta" || typeof message.delta !== "string") {
			return undefined;
		}
		return this.stamp({ type: "text_delta", delta: message.delta });
	}

	private stamp(partial: Record<string, unknown>): WikiRunEvent {
		const event = { ...partial, runId: this.runId, seq: this.seq, at: this.now() } as WikiRunEvent;
		this.seq += 1;
		return event;
	}
}

function asString(value: unknown): string | undefined {
	return typeof value === "string" ? value : undefined;
}

function asNumber(value: unknown): number {
	return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

const TOOL_INPUT_PREVIEW_LENGTH = 2_000;
const TOOL_OUTPUT_PREVIEW_LENGTH = 8_192;

function displayInputForTool(tool: string, args: unknown): string {
	if (typeof args !== "object" || args === null) {
		return "";
	}
	const input = args as Record<string, unknown>;
	const path = asString(input.path) ?? asString(input.file_path) ?? "";

	switch (tool) {
		case "bash":
			return clip(asString(input.command) ?? "", TOOL_INPUT_PREVIEW_LENGTH).text;
		case "read": {
			const window = [
				typeof input.offset === "number" ? `offset ${input.offset}` : "",
				typeof input.limit === "number" ? `limit ${input.limit}` : "",
			]
				.filter(Boolean)
				.join(", ");
			return window.length > 0 ? `${path} · ${window}` : path;
		}
		case "write": {
			const content = asString(input.content) ?? "";
			return `${path} · ${Buffer.byteLength(content, "utf8")} bytes`;
		}
		case "edit":
			return `${path} · exact replacement`;
		default:
			return "";
	}
}

function toolOutputPreview(result: unknown): { text: string; truncated: boolean } {
	if (typeof result !== "object" || result === null) {
		return { text: "", truncated: false };
	}
	const content = (result as Record<string, unknown>).content;
	if (!Array.isArray(content)) {
		return { text: "", truncated: false };
	}
	const text = content
		.flatMap((part) => {
			if (typeof part !== "object" || part === null) {
				return [];
			}
			const candidate = part as Record<string, unknown>;
			return candidate.type === "text" && typeof candidate.text === "string" ? [candidate.text] : [];
		})
		.join("\n");
	return clip(text, TOOL_OUTPUT_PREVIEW_LENGTH);
}

function clip(value: string, maxLength: number): { text: string; truncated: boolean } {
	return value.length <= maxLength
		? { text: value, truncated: false }
		: { text: `${value.slice(0, maxLength - 1)}…`, truncated: true };
}

/** A short, redacted rendering of tool arguments for the trace and the UI. */
export function summarizeArgs(args: unknown, maxLength = 160): string {
	if (typeof args !== "object" || args === null) {
		return "";
	}
	const parts: string[] = [];
	for (const [key, value] of Object.entries(args as Record<string, unknown>)) {
		const rendered = typeof value === "string" ? `"${value}"` : JSON.stringify(value);
		parts.push(`${key}=${rendered}`);
	}
	const joined = parts.join(", ");
	return joined.length <= maxLength ? joined : `${joined.slice(0, maxLength - 1)}…`;
}
