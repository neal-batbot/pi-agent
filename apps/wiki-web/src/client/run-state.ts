import type { ToolError, WikiRunEvent } from "@wiki-platform/contracts";
import type { StoredMessage } from "./api.js";

export interface ToolActivity {
	readonly toolCallId: string;
	readonly tool: string;
	readonly argsSummary: string;
	readonly displayInput: string;
	readonly status: "running" | "ok" | "failed";
	readonly durationMs?: number;
	readonly truncated?: boolean;
	readonly outputPreview?: string;
	readonly outputTruncated?: boolean;
}

export interface RunState {
	readonly runId?: string;
	readonly streaming: boolean;
	/** Assistant text accumulated so far this run. */
	readonly answer: string;
	readonly tools: readonly ToolActivity[];
	readonly error?: ToolError;
	readonly outcome?: string;
	/** Highest sequence number applied, for `Last-Event-ID` on reconnect. */
	readonly lastSeq: number;
	readonly queuePosition?: number;
}

export const EMPTY_RUN_STATE: RunState = {
	streaming: false,
	answer: "",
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

		case "text_delta":
			return { ...state, run: { ...run, answer: run.answer + event.delta, queuePosition: undefined } };

		case "tool_start":
			return {
				...state,
				run: {
					...run,
					tools: [
						...run.tools,
						{
							toolCallId: event.toolCallId,
							tool: event.tool,
							argsSummary: event.argsSummary,
							displayInput: event.displayInput || event.argsSummary,
							status: "running",
						},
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
									outputPreview: event.outputPreview,
									outputTruncated: event.outputTruncated,
								}
							: tool,
					),
				},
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

export function toolsFromRunEvents(events: readonly WikiRunEvent[]): readonly ToolActivity[] {
	return reduceRunEvents(initialChatState(), events).run.tools;
}

/**
 * Replaces a completed stream with the server's durable messages.
 *
 * The run identity and outcome remain available for feedback and reconnect
 * bookkeeping, while transient text and tools are cleared because the stored
 * assistant message now owns both.
 */
export function replaceWithStoredMessages(
	state: ChatState,
	messages: readonly StoredMessage[],
	completedRunId: string,
): ChatState {
	if (state.run.runId !== completedRunId) {
		return state;
	}
	return {
		messages,
		run: {
			...EMPTY_RUN_STATE,
			runId: state.run.runId,
			outcome: state.run.outcome,
			lastSeq: state.run.lastSeq,
		},
	};
}

/** Appends the user's message optimistically, before the server confirms it. */
export function appendLocalUserMessage(state: ChatState, content: string, at = new Date().toISOString()): ChatState {
	return {
		...state,
		messages: [...state.messages, { id: `local-${at}`, role: "user", content, createdAt: at }],
		run: { ...EMPTY_RUN_STATE, streaming: true },
	};
}
