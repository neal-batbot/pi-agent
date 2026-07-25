import type { EvidenceCitation } from "./evidence.js";
import type { TargetResolution } from "./target-context.js";
import type { ToolError } from "./tools.js";

/**
 * The normalized event stream of one Agent run.
 *
 * Pi's `AgentSessionEvent` is richer than what the platform is allowed to persist
 * or show: it carries hidden model reasoning and provider internals. The worker
 * projects it onto this union, which is the only shape that reaches the database
 * and the browser. Every event carries a monotonic `seq` so an SSE client can
 * resume from `Last-Event-ID` without gaps or duplicates.
 */
export type WikiRunEvent =
	| { type: "run_start"; runId: string; seq: number; sessionId: string; at: string }
	| { type: "queue_update"; runId: string; seq: number; position: number; at: string }
	| { type: "target_resolution"; runId: string; seq: number; resolution: TargetResolution; at: string }
	| { type: "text_delta"; runId: string; seq: number; delta: string; at: string }
	| { type: "message_end"; runId: string; seq: number; messageId: string; at: string }
	| {
			type: "tool_start";
			runId: string;
			seq: number;
			toolCallId: string;
			tool: string;
			argsSummary: string;
			at: string;
	  }
	| {
			type: "tool_end";
			runId: string;
			seq: number;
			toolCallId: string;
			tool: string;
			ok: boolean;
			durationMs: number;
			truncated: boolean;
			at: string;
	  }
	| { type: "citation"; runId: string; seq: number; citation: EvidenceCitation; at: string }
	| { type: "unresolved"; runId: string; seq: number; reason: string; missingEvidence: readonly string[]; at: string }
	| { type: "run_error"; runId: string; seq: number; error: ToolError; at: string }
	| { type: "run_end"; runId: string; seq: number; outcome: RunOutcome; usage: RunUsage; at: string };

export type WikiRunEventType = WikiRunEvent["type"];

export const WIKI_RUN_EVENT_TYPES: readonly WikiRunEventType[] = [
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
];

export type RunOutcome = "completed" | "unresolved" | "aborted" | "error" | "budget_exceeded";

export interface RunUsage {
	readonly inputTokens: number;
	readonly outputTokens: number;
	readonly costUsd: number;
	readonly toolCalls: number;
	readonly durationMs: number;
}

export const EMPTY_RUN_USAGE: RunUsage = { inputTokens: 0, outputTokens: 0, costUsd: 0, toolCalls: 0, durationMs: 0 };

export function isWikiRunEvent(value: unknown): value is WikiRunEvent {
	if (typeof value !== "object" || value === null) {
		return false;
	}
	const candidate = value as Record<string, unknown>;
	return (
		typeof candidate.type === "string" &&
		(WIKI_RUN_EVENT_TYPES as readonly string[]).includes(candidate.type) &&
		typeof candidate.runId === "string" &&
		typeof candidate.seq === "number" &&
		Number.isInteger(candidate.seq) &&
		candidate.seq >= 0 &&
		typeof candidate.at === "string"
	);
}

/** True when the event terminates the run and the client may close its stream. */
export function isTerminalRunEvent(event: WikiRunEvent): boolean {
	return event.type === "run_end";
}
