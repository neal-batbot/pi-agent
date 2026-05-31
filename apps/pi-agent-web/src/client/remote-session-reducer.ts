import type { AgentEvent } from "@earendil-works/pi-agent-core";
import type {
	Api,
	AssistantMessage,
	AssistantMessageEvent,
	KnownProvider,
	Model,
	ToolResultMessage,
} from "@earendil-works/pi-ai";
import { getModel } from "@earendil-works/pi-ai";
import type { AgentMessage, AgentState } from "@earendil-works/pi-web-ui";
import type {
	DaemonEvent,
	ModelSelection,
	ModelSummary,
	SessionHistoryResponse,
	SessionStatus,
} from "../shared/types.js";

export interface RemoteSessionState {
	agentState: AgentState;
	lastAgentEvent?: AgentEvent;
	timeline: DaemonEvent[];
	status: SessionStatus;
}

type MutableAgentState = Omit<AgentState, "isStreaming" | "streamingMessage" | "pendingToolCalls" | "errorMessage"> & {
	isStreaming: boolean;
	streamingMessage?: AgentMessage;
	pendingToolCalls: Set<string>;
	errorMessage?: string;
};

type AgentSessionEvent =
	| { type: "agent_start" }
	| { type: "agent_end"; messages: AgentMessage[] }
	| { type: "turn_start" }
	| { type: "turn_end"; message: AgentMessage; toolResults: ToolResultMessage<unknown>[] }
	| { type: "message_start"; message: AgentMessage }
	| { type: "message_update"; message: AgentMessage; assistantMessageEvent: AssistantMessageEvent }
	| { type: "message_end"; message: AgentMessage }
	| { type: "tool_execution_start"; toolCallId: string; toolName: string; args: unknown }
	| { type: "tool_execution_update"; toolCallId: string; toolName: string; args: unknown; partialResult: unknown }
	| { type: "tool_execution_end"; toolCallId: string; toolName: string; result: unknown; isError: boolean }
	| { type: "model_selected"; provider: string; id: string };

const DEFAULT_MODEL = {
	id: "unknown",
	name: "unknown",
	api: "unknown",
	provider: "unknown",
	baseUrl: "",
	reasoning: false,
	input: [],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	contextWindow: 0,
	maxTokens: 0,
} satisfies Model<Api>;
const PI_RUNTIME_DEFAULT_MODEL = { provider: "openai-codex", id: "gpt-5.3-codex" } satisfies ModelSelection;

const DEFAULT_USAGE = {
	input: 0,
	output: 0,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 0,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};
const INTERNAL_WORKSPACE_ACTION_RETRY_PREFIX = "[pi-agent-web internal workspace action retry]";
const INTERNAL_WORKSPACE_ACTION_RETRY_MARKER = "The previous turn ended without calling a workspace action tool.";

export function createRemoteSessionState(history: SessionHistoryResponse, models: ModelSummary[]): RemoteSessionState {
	return {
		agentState: createMutableAgentState({
			model: resolveModel(history.model, models),
			thinkingLevel: toThinkingLevel(history.thinkingLevel),
			messages: history.messages.filter(isVisibleAgentMessage),
		}),
		timeline: [],
		status: history.status,
	};
}

export function reduceDaemonEvent(state: RemoteSessionState, event: DaemonEvent): RemoteSessionState {
	const next: RemoteSessionState = {
		...state,
		agentState: cloneMutableAgentState(state.agentState),
		lastAgentEvent: undefined,
		timeline: [...state.timeline, event],
		status: event.status,
	};
	const agentState = next.agentState as MutableAgentState;

	switch (event.type) {
		case "runtime_started":
			return next;

		case "runtime_idle":
			agentState.isStreaming = false;
			agentState.streamingMessage = undefined;
			next.lastAgentEvent = { type: "agent_end", messages: [] };
			return next;

		case "extension_ui_request":
			return next;

		case "prompt_queued": {
			if (event.visibility === "internal" || isInternalControlPrompt(event.prompt)) {
				agentState.isStreaming = true;
				next.lastAgentEvent = { type: "agent_start" };
				return next;
			}
			if (hasTrailingUserMessage(agentState.messages, event.prompt)) {
				agentState.isStreaming = true;
				next.lastAgentEvent = { type: "agent_start" };
				return next;
			}
			const message: AgentMessage = { role: "user", content: event.prompt, timestamp: Date.now() };
			agentState.messages = [...agentState.messages, message];
			agentState.isStreaming = true;
			next.lastAgentEvent = { type: "agent_start" };
			return next;
		}

		case "agent_event": {
			const payload = normalizeAgentEvent(event.event);
			if (!payload) return next;
			return applyAgentEvent(next, payload);
		}

		case "runtime_error": {
			const message = createAssistantErrorMessage(agentState.model, event.message, "error");
			agentState.messages = [...agentState.messages, message];
			agentState.isStreaming = false;
			agentState.streamingMessage = undefined;
			agentState.errorMessage = event.message;
			next.status = "error";
			next.lastAgentEvent = { type: "message_end", message };
			return next;
		}

		case "runtime_aborted": {
			if (agentState.streamingMessage?.role === "assistant") {
				const aborted: AssistantMessage = {
					...agentState.streamingMessage,
					stopReason: "aborted",
					errorMessage: "Run aborted.",
				};
				agentState.messages = appendMessageIfMissing(agentState.messages, aborted);
				next.lastAgentEvent = { type: "message_end", message: aborted };
			}
			agentState.isStreaming = false;
			agentState.streamingMessage = undefined;
			next.status = "idle";
			return next;
		}

		case "runtime_stopped":
			agentState.isStreaming = false;
			agentState.streamingMessage = undefined;
			next.lastAgentEvent = { type: "agent_end", messages: [] };
			return next;
	}
}

export function enqueueLocalPrompt(state: RemoteSessionState, prompt: string): RemoteSessionState {
	const next: RemoteSessionState = {
		...state,
		agentState: cloneMutableAgentState(state.agentState),
		lastAgentEvent: { type: "agent_start" },
		status: "streaming",
	};
	const agentState = next.agentState as MutableAgentState;
	if (!hasTrailingUserMessage(agentState.messages, prompt)) {
		agentState.messages = [...agentState.messages, { role: "user", content: prompt, timestamp: Date.now() }];
	}
	agentState.isStreaming = true;
	return next;
}

export function updateRemoteSessionModel(
	state: RemoteSessionState,
	selection: ModelSelection,
	models: ModelSummary[],
): RemoteSessionState {
	const next: RemoteSessionState = {
		...state,
		agentState: cloneMutableAgentState(state.agentState),
		lastAgentEvent: { type: "agent_end", messages: [] },
	};
	next.agentState.model = resolveModel(selection, models);
	return next;
}

function applyAgentEvent(state: RemoteSessionState, event: AgentSessionEvent): RemoteSessionState {
	const agentState = state.agentState as MutableAgentState;

	switch (event.type) {
		case "agent_start":
			agentState.isStreaming = true;
			state.lastAgentEvent = event;
			return state;

		case "turn_start":
			state.lastAgentEvent = event;
			return state;

		case "message_start":
			if (!isVisibleAgentMessage(event.message)) {
				state.lastAgentEvent = { type: "agent_start" };
				return state;
			}
			agentState.streamingMessage = event.message;
			state.lastAgentEvent = event;
			return state;

		case "message_update":
			agentState.streamingMessage = event.message;
			state.lastAgentEvent = event;
			return state;

		case "message_end":
			if (!isVisibleAgentMessage(event.message)) {
				state.lastAgentEvent = { type: "agent_start" };
				return state;
			}
			agentState.streamingMessage = undefined;
			agentState.messages = appendMessageIfMissing(agentState.messages, event.message);
			state.lastAgentEvent = event;
			return state;

		case "tool_execution_start": {
			const pending = new Set(agentState.pendingToolCalls);
			pending.add(event.toolCallId);
			agentState.pendingToolCalls = pending;
			state.lastAgentEvent = event;
			return state;
		}

		case "tool_execution_update":
			state.lastAgentEvent = event;
			return state;

		case "tool_execution_end": {
			const pending = new Set(agentState.pendingToolCalls);
			pending.delete(event.toolCallId);
			agentState.pendingToolCalls = pending;
			state.lastAgentEvent = event;
			const toolResult = toToolResultMessage(event);
			if (toolResult) {
				agentState.messages = appendMessageIfMissing(agentState.messages, toolResult);
			}
			return state;
		}

		case "turn_end":
			agentState.messages = appendMessageIfMissing(agentState.messages, event.message);
			for (const toolResult of event.toolResults) {
				agentState.messages = appendMessageIfMissing(agentState.messages, toolResult);
			}
			if (event.message.role === "assistant" && event.message.errorMessage) {
				agentState.errorMessage = event.message.errorMessage;
			}
			state.lastAgentEvent = event;
			return state;

		case "agent_end":
			agentState.isStreaming = false;
			agentState.streamingMessage = undefined;
			for (const message of event.messages) {
				if (isVisibleAgentMessage(message)) {
					agentState.messages = appendMessageIfMissing(agentState.messages, message);
				}
			}
			state.status = "idle";
			state.lastAgentEvent = event;
			return state;

		case "model_selected":
			agentState.model = resolveModel({ provider: event.provider, id: event.id }, []);
			state.lastAgentEvent = { type: "agent_end", messages: [] };
			return state;
	}
}

function createMutableAgentState(initialState: {
	model: Model<Api>;
	thinkingLevel: AgentState["thinkingLevel"];
	messages: AgentMessage[];
}): MutableAgentState {
	let tools = [] as MutableAgentState["tools"];
	let messages = initialState.messages.slice();
	return {
		systemPrompt: "",
		model: initialState.model,
		thinkingLevel: initialState.thinkingLevel,
		get tools() {
			return tools;
		},
		set tools(nextTools) {
			tools = nextTools.slice();
		},
		get messages() {
			return messages;
		},
		set messages(nextMessages) {
			messages = nextMessages.slice();
		},
		isStreaming: false,
		streamingMessage: undefined,
		pendingToolCalls: new Set<string>(),
		errorMessage: undefined,
	};
}

function cloneMutableAgentState(state: AgentState): MutableAgentState {
	const mutable = createMutableAgentState({
		model: state.model as Model<Api>,
		thinkingLevel: state.thinkingLevel,
		messages: state.messages,
	});
	mutable.systemPrompt = state.systemPrompt;
	mutable.tools = state.tools;
	mutable.isStreaming = state.isStreaming;
	mutable.streamingMessage = state.streamingMessage;
	mutable.pendingToolCalls = new Set(state.pendingToolCalls);
	mutable.errorMessage = state.errorMessage;
	return mutable;
}

function normalizeAgentEvent(value: unknown): AgentSessionEvent | undefined {
	if (!isAgentEventPayload(value)) return undefined;
	return value;
}

function isAgentEventPayload(value: unknown): value is AgentSessionEvent {
	if (!isRecord(value) || typeof value.type !== "string") return false;
	switch (value.type) {
		case "agent_start":
		case "turn_start":
			return true;
		case "agent_end":
			return isAgentMessageArray(value.messages);
		case "turn_end":
			return isAgentMessage(value.message) && isToolResultMessageArray(value.toolResults);
		case "message_start":
		case "message_end":
			return isAgentMessage(value.message);
		case "message_update":
			return isAgentMessage(value.message) && isAssistantMessageEvent(value.assistantMessageEvent);
		case "tool_execution_start":
		case "tool_execution_update":
			return typeof value.toolCallId === "string" && typeof value.toolName === "string";
		case "tool_execution_end":
			return (
				typeof value.toolCallId === "string" &&
				typeof value.toolName === "string" &&
				typeof value.isError === "boolean"
			);
		case "model_selected":
			return typeof value.provider === "string" && typeof value.id === "string";
		default:
			return false;
	}
}

function isAgentMessage(value: unknown): value is AgentMessage {
	if (!isRecord(value) || typeof value.role !== "string") return false;
	if (value.role === "user") return typeof value.timestamp === "number" && "content" in value;
	if (value.role === "assistant") return isAssistantMessage(value);
	if (value.role === "toolResult") return isToolResultMessage(value);
	return false;
}

function isVisibleAgentMessage(value: unknown): value is AgentMessage {
	if (!isAgentMessage(value)) return false;
	if (value.role !== "user") return true;
	return !isInternalControlPrompt(userMessageText(value));
}

function isAssistantMessage(value: unknown): value is AssistantMessage {
	return (
		isRecord(value) &&
		value.role === "assistant" &&
		Array.isArray(value.content) &&
		typeof value.api === "string" &&
		typeof value.provider === "string" &&
		typeof value.model === "string" &&
		isUsage(value.usage) &&
		typeof value.stopReason === "string" &&
		typeof value.timestamp === "number"
	);
}

function isToolResultMessage(value: unknown): value is ToolResultMessage<unknown> {
	return (
		isRecord(value) &&
		value.role === "toolResult" &&
		typeof value.toolCallId === "string" &&
		typeof value.toolName === "string" &&
		Array.isArray(value.content) &&
		typeof value.isError === "boolean" &&
		typeof value.timestamp === "number"
	);
}

function isAgentMessageArray(value: unknown): value is AgentMessage[] {
	return Array.isArray(value) && value.every(isAgentMessage);
}

function isToolResultMessageArray(value: unknown): value is ToolResultMessage<unknown>[] {
	return Array.isArray(value) && value.every(isToolResultMessage);
}

function isAssistantMessageEvent(value: unknown): value is AssistantMessageEvent {
	if (!isRecord(value) || typeof value.type !== "string") return false;
	if ("partial" in value) return isAssistantMessage(value.partial);
	if ("message" in value) return isAssistantMessage(value.message);
	if ("error" in value) return isAssistantMessage(value.error);
	return value.type.endsWith("_delta") && typeof value.delta === "string";
}

function isUsage(value: unknown): value is AssistantMessage["usage"] {
	return (
		isRecord(value) &&
		typeof value.input === "number" &&
		typeof value.output === "number" &&
		typeof value.cacheRead === "number" &&
		typeof value.cacheWrite === "number" &&
		typeof value.totalTokens === "number" &&
		isRecord(value.cost) &&
		typeof value.cost.total === "number"
	);
}

function toToolResultMessage(
	event: Extract<AgentSessionEvent, { type: "tool_execution_end" }>,
): ToolResultMessage<unknown> | undefined {
	if (isToolResultMessage(event.result)) return event.result;
	if (!isRecord(event.result)) return undefined;
	const content = event.result.content;
	return {
		role: "toolResult",
		toolCallId: event.toolCallId,
		toolName: event.toolName,
		content: Array.isArray(content) ? content.filter(isTextContent) : [],
		details: "details" in event.result ? event.result.details : event.result,
		isError: event.isError,
		timestamp: Date.now(),
	};
}

function isTextContent(value: unknown): value is { type: "text"; text: string } {
	return isRecord(value) && value.type === "text" && typeof value.text === "string";
}

function appendMessageIfMissing(messages: AgentMessage[], message: AgentMessage): AgentMessage[] {
	const lastMessage = messages.at(-1);
	if (
		message.role === "user" &&
		lastMessage?.role === "user" &&
		userMessageText(lastMessage) === userMessageText(message)
	) {
		return [...messages.slice(0, -1), message];
	}
	if (messages.some((existing) => messageKey(existing) === messageKey(message))) return messages;
	return [...messages, message];
}

function hasTrailingUserMessage(messages: AgentMessage[], content: string): boolean {
	const message = messages.at(-1);
	if (message?.role !== "user") return false;
	if (typeof message.content === "string") return message.content === content;
	if (!Array.isArray(message.content)) return false;
	return message.content.some((part) => {
		if (typeof part !== "object" || part === null || !("text" in part)) return false;
		return part.text === content;
	});
}

function messageKey(message: AgentMessage): string {
	if (message.role === "toolResult") return `tool:${message.toolCallId}`;
	if (message.role === "assistant") return `assistant:${message.timestamp}:${message.model}:${message.stopReason}`;
	return `user:${message.timestamp}`;
}

function userMessageText(message: Extract<AgentMessage, { role: "user" }>): string {
	if (typeof message.content === "string") return message.content;
	return message.content
		.filter(isTextContent)
		.map((content) => content.text)
		.join("\n");
}

function isInternalControlPrompt(value: unknown): boolean {
	return (
		typeof value === "string" &&
		(value.startsWith(INTERNAL_WORKSPACE_ACTION_RETRY_PREFIX) ||
			value.startsWith(INTERNAL_WORKSPACE_ACTION_RETRY_MARKER))
	);
}

function createAssistantErrorMessage(
	model: Model<Api>,
	message: string,
	stopReason: "aborted" | "error",
): AssistantMessage {
	return {
		role: "assistant",
		content: [{ type: "text", text: message }],
		api: model.api,
		provider: model.provider,
		model: model.id,
		usage: DEFAULT_USAGE,
		stopReason,
		errorMessage: message,
		timestamp: Date.now(),
	};
}

function resolveModel(selection: ModelSelection | undefined, models: ModelSummary[]): Model<Api> {
	if (!selection) {
		const fallback =
			models.find(
				(model) =>
					model.configured &&
					model.provider === PI_RUNTIME_DEFAULT_MODEL.provider &&
					model.id === PI_RUNTIME_DEFAULT_MODEL.id,
			) ||
			models.find((model) => model.configured) ||
			models[0];
		if (!fallback) return DEFAULT_MODEL;
		return resolveModel({ provider: fallback.provider, id: fallback.id }, models);
	}
	const knownModel = getModel(selection.provider as KnownProvider, selection.id as never);
	if (knownModel) return knownModel as Model<Api>;
	const summary = models.find((model) => model.provider === selection.provider && model.id === selection.id);
	if (!summary) return { ...DEFAULT_MODEL, id: selection.id, name: selection.id, provider: selection.provider };
	return {
		id: summary.id,
		name: summary.name,
		api: "unknown",
		provider: summary.provider,
		baseUrl: "",
		reasoning: summary.reasoning,
		input: summary.supportsImages ? ["text", "image"] : ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: summary.contextWindow,
		maxTokens: summary.maxTokens,
	};
}

function toThinkingLevel(value: string): AgentState["thinkingLevel"] {
	if (value === "minimal" || value === "low" || value === "medium" || value === "high" || value === "xhigh") {
		return value;
	}
	return "off";
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}
