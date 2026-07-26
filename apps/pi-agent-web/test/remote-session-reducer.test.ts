import type { AgentEvent } from "@earendil-works/pi-agent-core";
import type { AssistantMessage, ToolResultMessage } from "@earendil-works/pi-ai";
import { describe, expect, it } from "vitest";
import {
	createRemoteSessionState,
	enqueueLocalPrompt,
	reduceDaemonEvent,
	updateRemoteSessionModel,
} from "../src/client/remote-session-reducer.js";
import type { DaemonEvent, ModelSummary, SessionHistoryResponse } from "../src/shared/types.js";

const models: ModelSummary[] = [
	{
		provider: "test-provider",
		id: "test-model",
		name: "Test Model",
		contextWindow: 128000,
		maxTokens: 4096,
		reasoning: false,
		supportsImages: false,
		configured: true,
	},
];
const internalRetryPrompt = [
	"[pi-agent-web internal workspace action retry]",
	"The previous turn ended without calling a workspace action tool.",
].join("\n");
const legacyInternalRetryPrompt = [
	"The previous turn ended without calling a workspace action tool.",
	"",
	"The user's request requires a real workspace action, not a text-only promise.",
	"",
	"Call write, edit, or artifacts now to complete this request:",
].join("\n");

function history(messages = [] as SessionHistoryResponse["messages"]): SessionHistoryResponse {
	return {
		sessionId: "session-1",
		messages,
		model: { provider: "test-provider", id: "test-model" },
		thinkingLevel: "off",
		status: "idle",
	};
}

function assistantMessage(text: string, timestamp = 1): AssistantMessage {
	return {
		role: "assistant",
		content: [{ type: "text", text }],
		api: "unknown",
		provider: "test-provider",
		model: "test-model",
		usage: {
			input: 1,
			output: 2,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 3,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "stop",
		timestamp,
	};
}

function agentEvent(event: AgentEvent): DaemonEvent {
	return { type: "agent_event", sessionId: "session-1", event, status: "streaming" };
}

describe("remote session reducer", () => {
	it("hydrates AgentState messages from history", () => {
		const state = createRemoteSessionState(
			history([{ role: "user", content: "hello", timestamp: 1 }, assistantMessage("hi", 2)]),
			models,
		);

		expect(state.agentState.messages).toHaveLength(2);
		expect(state.agentState.messages[0]?.role).toBe("user");
		expect(state.agentState.model.id).toBe("test-model");
	});

	it("filters internal retry prompts from hydrated history", () => {
		const toolResult: ToolResultMessage<unknown> = {
			role: "toolResult",
			toolCallId: "tool-1",
			toolName: "write",
			content: [{ type: "text", text: "ok" }],
			isError: false,
			timestamp: 4,
		};
		const state = createRemoteSessionState(
			history([
				{ role: "user", content: "create file", timestamp: 1 },
				assistantMessage("fake success", 2),
				{ role: "user", content: internalRetryPrompt, timestamp: 3 },
				toolResult,
				assistantMessage("done", 5),
			]),
			models,
		);

		expect(state.agentState.messages.map((message) => message.role)).toEqual([
			"user",
			"assistant",
			"toolResult",
			"assistant",
		]);
		expect(JSON.stringify(state.agentState.messages)).not.toContain("internal workspace action retry");
	});

	it("filters legacy guard retry prompts whose persisted text has no prefix", () => {
		const state = createRemoteSessionState(
			history([{ role: "user", content: [{ type: "text", text: legacyInternalRetryPrompt }], timestamp: 1 }]),
			models,
		);

		expect(state.agentState.messages).toEqual([]);
	});

	it("uses the first configured model when history has no model", () => {
		const state = createRemoteSessionState({ ...history(), model: undefined }, models);

		expect(state.agentState.model).toMatchObject({
			id: "test-model",
			name: "Test Model",
			provider: "test-provider",
		});
	});

	it("prefers the Pi runtime default model for empty history when it is configured", () => {
		const state = createRemoteSessionState({ ...history(), model: undefined }, [
			...models,
			{
				provider: "openai-codex",
				id: "gpt-5.3-codex",
				name: "GPT 5.3 Codex",
				contextWindow: 272000,
				maxTokens: 128000,
				reasoning: true,
				supportsImages: true,
				configured: true,
			},
		]);

		expect(state.agentState.model).toMatchObject({ provider: "openai-codex", id: "gpt-5.3-codex" });
	});

	it("adds a user message for prompt events", () => {
		let state = createRemoteSessionState(history(), models);
		state = reduceDaemonEvent(state, {
			type: "prompt_queued",
			sessionId: "session-1",
			prompt: "run checks",
			status: "streaming",
		});

		expect(state.agentState.isStreaming).toBe(true);
		expect(state.agentState.messages).toMatchObject([{ role: "user", content: "run checks" }]);
		expect(state.lastAgentEvent?.type).toBe("agent_start");
	});

	it("does not add internal retry prompt events to visible chat messages", () => {
		let state = createRemoteSessionState(history(), models);
		state = reduceDaemonEvent(state, {
			type: "prompt_queued",
			sessionId: "session-1",
			prompt: internalRetryPrompt,
			status: "streaming",
		});
		state = reduceDaemonEvent(
			state,
			agentEvent({
				type: "message_end",
				message: { role: "user", content: [{ type: "text", text: internalRetryPrompt }], timestamp: 2 },
			}),
		);

		expect(state.agentState.isStreaming).toBe(true);
		expect(state.agentState.messages).toEqual([]);
		expect(state.lastAgentEvent?.type).toBe("agent_start");
	});

	it("does not add legacy internal retry user messages to visible chat messages", () => {
		let state = createRemoteSessionState(history(), models);
		state = reduceDaemonEvent(
			state,
			agentEvent({
				type: "message_end",
				message: { role: "user", content: [{ type: "text", text: legacyInternalRetryPrompt }], timestamp: 2 },
			}),
		);

		expect(state.agentState.messages).toEqual([]);
	});

	it("keeps tool results visible after an internal retry prompt", () => {
		let state = createRemoteSessionState(history(), models);
		const result: ToolResultMessage<unknown> = {
			role: "toolResult",
			toolCallId: "tool-1",
			toolName: "write",
			content: [{ type: "text", text: "ok" }],
			isError: false,
			timestamp: 3,
		};

		state = reduceDaemonEvent(state, {
			type: "prompt_queued",
			sessionId: "session-1",
			prompt: internalRetryPrompt,
			status: "streaming",
		});
		state = reduceDaemonEvent(
			state,
			agentEvent({ type: "tool_execution_end", toolCallId: "tool-1", toolName: "write", result, isError: false }),
		);

		expect(state.agentState.messages).toEqual([result]);
	});

	it("optimistically adds a local user prompt and ignores duplicate prompt_queued echoes", () => {
		let state = createRemoteSessionState(history(), models);

		state = enqueueLocalPrompt(state, "run checks");
		expect(state.agentState.messages).toMatchObject([{ role: "user", content: "run checks" }]);
		expect(state.agentState.isStreaming).toBe(true);
		expect(state.lastAgentEvent?.type).toBe("agent_start");

		state = reduceDaemonEvent(state, {
			type: "prompt_queued",
			sessionId: "session-1",
			prompt: "run checks",
			status: "streaming",
		});

		expect(state.agentState.messages).toHaveLength(1);
		expect(state.agentState.messages[0]).toMatchObject({ role: "user", content: "run checks" });
	});

	it("exposes normalized message_update events", () => {
		let state = createRemoteSessionState(history(), models);
		const message = assistantMessage("partial");
		state = reduceDaemonEvent(
			state,
			agentEvent({
				type: "message_update",
				message,
				assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "partial", partial: message },
			}),
		);

		expect(state.agentState.streamingMessage).toEqual(message);
		expect(state.lastAgentEvent).toMatchObject({ type: "message_update", message });
	});

	it("stores assistant message_end as a normal assistant message", () => {
		let state = createRemoteSessionState(history(), models);
		const message = assistantMessage("done");
		state = reduceDaemonEvent(state, agentEvent({ type: "message_end", message }));

		expect(state.agentState.streamingMessage).toBeUndefined();
		expect(state.agentState.messages).toEqual([message]);
	});

	it("does not duplicate optimistic user messages when final runtime messages arrive", () => {
		let state = createRemoteSessionState(history(), models);
		state = reduceDaemonEvent(state, {
			type: "prompt_queued",
			sessionId: "session-1",
			prompt: "please reply OK",
			status: "streaming",
		});
		state = reduceDaemonEvent(
			state,
			agentEvent({
				type: "agent_end",
				messages: [
					{
						role: "user",
						content: [{ type: "text", text: "please reply OK" }],
						timestamp: 42,
					},
					assistantMessage("OK", 43),
				],
			}),
		);

		expect(state.agentState.messages.map((message) => message.role)).toEqual(["user", "assistant"]);
	});

	it("renders runtime errors as assistant errors without raw payload", () => {
		let state = createRemoteSessionState(history(), models);
		state = reduceDaemonEvent(state, {
			type: "runtime_error",
			sessionId: "session-1",
			message: "provider failed",
			status: "error",
		});

		const message = state.agentState.messages[0];
		expect(message).toMatchObject({ role: "assistant", errorMessage: "provider failed" });
		expect(JSON.stringify(message)).not.toContain("runtime_error");
		expect(state.status).toBe("error");
	});

	it("updates the selected model with a full AgentState model", () => {
		let state = createRemoteSessionState(history(), models);
		state = updateRemoteSessionModel(state, { provider: "test-provider", id: "test-model" }, models);

		expect(state.agentState.model).toMatchObject({
			id: "test-model",
			name: "Test Model",
			contextWindow: 128000,
			maxTokens: 4096,
		});
	});

	it("tracks pending and completed tool calls", () => {
		let state = createRemoteSessionState(history(), models);
		const result: ToolResultMessage<unknown> = {
			role: "toolResult",
			toolCallId: "tool-1",
			toolName: "bash",
			content: [{ type: "text", text: "ok" }],
			isError: false,
			timestamp: 3,
		};

		state = reduceDaemonEvent(
			state,
			agentEvent({ type: "tool_execution_start", toolCallId: "tool-1", toolName: "bash", args: { cmd: "pwd" } }),
		);
		expect(state.agentState.pendingToolCalls.has("tool-1")).toBe(true);

		state = reduceDaemonEvent(
			state,
			agentEvent({ type: "tool_execution_end", toolCallId: "tool-1", toolName: "bash", result, isError: false }),
		);

		expect(state.agentState.pendingToolCalls.has("tool-1")).toBe(false);
		expect(state.agentState.messages).toEqual([result]);
	});

	it("does not duplicate tool results when tool_execution_end and turn_end share a tool call", () => {
		let state = createRemoteSessionState(history(), models);
		const result: ToolResultMessage<unknown> = {
			role: "toolResult",
			toolCallId: "tool-1",
			toolName: "artifacts",
			content: [{ type: "text", text: "created artifact" }],
			isError: false,
			timestamp: 10,
		};

		state = reduceDaemonEvent(
			state,
			agentEvent({
				type: "tool_execution_end",
				toolCallId: "tool-1",
				toolName: "artifacts",
				result,
				isError: false,
			}),
		);
		state = reduceDaemonEvent(
			state,
			agentEvent({
				type: "turn_end",
				message: assistantMessage("done", 11),
				toolResults: [{ ...result, timestamp: 12 }],
			}),
		);

		expect(state.agentState.messages.filter((message) => message.role === "toolResult")).toHaveLength(1);
		expect(state.agentState.messages.map((message) => message.role)).toEqual(["toolResult", "assistant"]);
	});
});
