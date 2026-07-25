import type { EvidenceCitation, TargetResolution, ToolError, WikiRunEvent } from "@wiki-platform/contracts";
import type { StoredMessage } from "./api.js";

export interface ToolActivity {
	readonly toolCallId: string;
	readonly tool: string;
	readonly argsSummary: string;
	readonly status: "running" | "ok" | "failed";
	readonly durationMs?: number;
	readonly truncated?: boolean;
}

export interface UnresolvedNotice {
	readonly reason: string;
	readonly missingEvidence: readonly string[];
}

export interface RunState {
	readonly runId?: string;
	readonly streaming: boolean;
	/** Assistant text accumulated so far this run. */
	readonly answer: string;
	readonly citations: readonly EvidenceCitation[];
	readonly tools: readonly ToolActivity[];
	readonly targetResolution?: TargetResolution;
	readonly unresolved?: UnresolvedNotice;
	readonly error?: ToolError;
	readonly outcome?: string;
	/** Highest sequence number applied, for `Last-Event-ID` on reconnect. */
	readonly lastSeq: number;
	readonly queuePosition?: number;
}

export const EMPTY_RUN_STATE: RunState = {
	streaming: false,
	answer: "",
	citations: [],
	tools: [],
	lastSeq: -1,
};

export interface ChatState {
	readonly messages: readonly StoredMessage[];
	readonly run: RunState;
}

export function initialChatState(messages: readonly StoredMessage[] = []): ChatState {
	return { messages, run: EMPTY_RUN_STATE };
}

/**
 * Folds one run event into view state.
 *
 * Pure, and never mutates: the browser and the tests see the same function, and a
 * replayed event stream reproduces exactly the same screen. Events at or below
 * `lastSeq` are ignored, so replaying the durable log after a reconnect cannot
 * double an answer.
 */
export function reduceRunEvent(state: ChatState, event: WikiRunEvent): ChatState {
	if (event.seq <= state.run.lastSeq && event.runId === state.run.runId) {
		return state;
	}

	const run = { ...state.run, runId: event.runId, lastSeq: Math.max(state.run.lastSeq, event.seq) };

	switch (event.type) {
		case "run_start":
			return { ...state, run: { ...EMPTY_RUN_STATE, runId: event.runId, streaming: true, lastSeq: event.seq } };

		case "queue_update":
			return { ...state, run: { ...run, queuePosition: event.position } };

		case "target_resolution":
			return { ...state, run: { ...run, targetResolution: event.resolution } };

		case "text_delta":
			return { ...state, run: { ...run, answer: run.answer + event.delta, queuePosition: undefined } };

		case "tool_start":
			return {
				...state,
				run: {
					...run,
					tools: [
						...run.tools,
						{ toolCallId: event.toolCallId, tool: event.tool, argsSummary: event.argsSummary, status: "running" },
					],
				},
			};

		case "tool_end":
			return {
				...state,
				run: {
					...run,
					tools: run.tools.map((tool) =>
						tool.toolCallId === event.toolCallId
							? {
									...tool,
									status: event.ok ? "ok" : "failed",
									durationMs: event.durationMs,
									truncated: event.truncated,
								}
							: tool,
					),
				},
			};

		case "citation":
			// Citations arrive as evidence is gathered, so the panel fills while the
			// answer is still being written — the user watches the sourcing happen.
			return run.citations.some((existing) => existing.citationId === event.citation.citationId)
				? { ...state, run }
				: { ...state, run: { ...run, citations: [...run.citations, event.citation] } };

		case "unresolved":
			return {
				...state,
				run: { ...run, unresolved: { reason: event.reason, missingEvidence: event.missingEvidence } },
			};

		case "run_error":
			return { ...state, run: { ...run, error: event.error } };

		case "run_end":
			return {
				...state,
				run: { ...run, streaming: false, outcome: event.outcome, queuePosition: undefined },
			};

		default:
			return { ...state, run };
	}
}

export function reduceRunEvents(state: ChatState, events: readonly WikiRunEvent[]): ChatState {
	return events.reduce(reduceRunEvent, state);
}

/** Appends the user's message optimistically, before the server confirms it. */
export function appendLocalUserMessage(state: ChatState, content: string, at = new Date().toISOString()): ChatState {
	return {
		...state,
		messages: [...state.messages, { id: `local-${at}`, role: "user", content, createdAt: at }],
		run: { ...EMPTY_RUN_STATE, streaming: true },
	};
}

/**
 * Whether the answer should be presented as a real answer.
 *
 * An unresolved run, or one whose evidence never materialized, must not be shown
 * as though it were sourced — that presentation is the failure this platform
 * exists to prevent.
 */
export function answerIsEvidenced(run: RunState): boolean {
	return !run.unresolved && !run.error && run.citations.length > 0;
}
