import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import { describe, expect, it } from "vitest";
import {
	createScopedSessionPaths,
	findArtifactToolCall,
	getSuccessfulArtifactToolEnd,
	RemotePiAgentSession,
} from "../src/client/remote-session.js";
import type { DaemonEvent, ModelSummary, SessionHistoryResponse } from "../src/shared/types.js";

type WebSocketMessageListener = (message: { data: string }) => void;

class FakeWebSocket {
	static instances: FakeWebSocket[] = [];
	private readonly messageListeners = new Set<WebSocketMessageListener>();

	constructor(readonly url: string) {
		FakeWebSocket.instances.push(this);
	}

	addEventListener(type: string, listener: WebSocketMessageListener): void {
		if (type === "message") this.messageListeners.add(listener);
	}

	close(): void {}

	emit(event: DaemonEvent): void {
		this.emitRaw(JSON.stringify(event));
	}

	emitRaw(data: string): void {
		for (const listener of this.messageListeners) {
			listener({ data });
		}
	}
}

function assistantMessageWithToolCall(toolName: string, id: string): AssistantMessage {
	return {
		role: "assistant",
		content: [
			{
				type: "toolCall",
				id,
				name: toolName,
				arguments: { command: "create", filename: "demo.html", content: "<h1>Demo</h1>" },
			},
		],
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
		timestamp: 1,
	};
}

const history: SessionHistoryResponse = {
	sessionId: "session-1",
	messages: [],
	model: { provider: "test-provider", id: "test-model" },
	thinkingLevel: "off",
	status: "idle",
};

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
	{
		provider: "test-provider",
		id: "next-model",
		name: "Next Model",
		contextWindow: 128000,
		maxTokens: 4096,
		reasoning: false,
		supportsImages: false,
		configured: true,
	},
];

describe("remote session paths", () => {
	it("builds workspace-scoped session paths without leaking raw workspace paths", () => {
		const paths = createScopedSessionPaths("project-1:workspace-0123456789abcdef", "session-1");

		expect(paths.history).toBe("/api/workspaces/project-1%3Aworkspace-0123456789abcdef/sessions/session-1/history");
		expect(paths.prompt).toBe("/api/workspaces/project-1%3Aworkspace-0123456789abcdef/sessions/session-1/prompt");
		expect(paths.events).toBe("/api/workspaces/project-1%3Aworkspace-0123456789abcdef/sessions/session-1/events");
		expect(JSON.stringify(paths)).not.toContain("/Users/");
	});
});

describe("RemotePiAgentSession event scope", () => {
	it("ignores daemon events for a different session", () => {
		FakeWebSocket.instances = [];
		const originalWebSocket = globalThis.WebSocket;
		globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
		try {
			const session = new RemotePiAgentSession("workspace-1", "session-1", "http://localhost", history, models);
			const socket = FakeWebSocket.instances[0];
			if (!socket) throw new Error("Expected websocket");

			socket.emit({
				type: "prompt_queued",
				sessionId: "session-2",
				prompt: "wrong session prompt",
				status: "streaming",
			});
			expect(session.state.messages).toEqual([]);
			expect(session.status).toBe("idle");

			socket.emit({
				type: "prompt_queued",
				sessionId: "session-1",
				prompt: "right session prompt",
				status: "streaming",
			});
			expect(session.state.messages).toMatchObject([{ role: "user", content: "right session prompt" }]);
			expect(session.status).toBe("streaming");

			session.close();
		} finally {
			globalThis.WebSocket = originalWebSocket;
		}
	});

	it("ignores malformed websocket messages without changing session state", () => {
		FakeWebSocket.instances = [];
		const originalWebSocket = globalThis.WebSocket;
		globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
		try {
			const session = new RemotePiAgentSession("workspace-1", "session-1", "http://localhost", history, models);
			const socket = FakeWebSocket.instances[0];
			if (!socket) throw new Error("Expected websocket");

			socket.emitRaw("{not json");
			socket.emitRaw(JSON.stringify({ type: "prompt_queued", sessionId: "session-1", status: "unknown" }));

			expect(session.state.messages).toEqual([]);
			expect(session.status).toBe("idle");

			session.close();
		} finally {
			globalThis.WebSocket = originalWebSocket;
		}
	});

	it("surfaces structured server errors from prompt requests", async () => {
		FakeWebSocket.instances = [];
		const originalWebSocket = globalThis.WebSocket;
		const originalFetch = globalThis.fetch;
		globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
		globalThis.fetch = (async () =>
			({
				ok: false,
				status: 400,
				statusText: "Bad Request",
				json: async () => ({ error: "Prompt is required" }),
			}) as Response) as typeof fetch;
		try {
			const session = new RemotePiAgentSession("workspace-1", "session-1", "http://localhost", history, models);

			await expect(session.prompt("hello")).rejects.toThrow("Prompt is required");

			expect(session.status).toBe("error");
			expect(session.state.errorMessage).toBe("Prompt is required");
			expect(session.state.messages).toMatchObject([
				{ role: "user", content: "hello" },
				{ role: "assistant", errorMessage: "Prompt is required" },
			]);

			session.close();
		} finally {
			globalThis.WebSocket = originalWebSocket;
			globalThis.fetch = originalFetch;
		}
	});

	it("notifies subscribers with the local user prompt before the server request resolves", async () => {
		FakeWebSocket.instances = [];
		const originalWebSocket = globalThis.WebSocket;
		const originalFetch = globalThis.fetch;
		let resolveFetch: (() => void) | undefined;
		const requestedUrls: string[] = [];
		globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
		globalThis.fetch = (async (input) => {
			requestedUrls.push(String(input));
			await new Promise<void>((resolve) => {
				resolveFetch = resolve;
			});
			return {
				ok: true,
				status: 200,
				json: async () => ({ ok: true }),
			} as Response;
		}) as typeof fetch;
		try {
			const session = new RemotePiAgentSession("workspace-1", "session-1", "http://localhost", history, models);
			const events: string[] = [];
			session.subscribe((event) => events.push(event.type));

			const promptPromise = session.prompt("Reply with OK only.");

			expect(events).toEqual(["agent_start"]);
			expect(session.status).toBe("streaming");
			expect(session.state.messages).toMatchObject([{ role: "user", content: "Reply with OK only." }]);
			expect(requestedUrls).toEqual(["http://localhost/api/workspaces/workspace-1/sessions/session-1/prompt"]);

			resolveFetch?.();
			await promptPromise;
			session.close();
		} finally {
			globalThis.WebSocket = originalWebSocket;
			globalThis.fetch = originalFetch;
		}
	});

	it("surfaces structured server errors from abort requests", async () => {
		FakeWebSocket.instances = [];
		const originalWebSocket = globalThis.WebSocket;
		const originalFetch = globalThis.fetch;
		globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
		globalThis.fetch = (async () =>
			({
				ok: false,
				status: 500,
				statusText: "Internal Server Error",
				json: async () => ({ error: "daemon unavailable" }),
			}) as Response) as typeof fetch;
		try {
			const session = new RemotePiAgentSession("workspace-1", "session-1", "http://localhost", history, models);

			session.abort();
			await new Promise((resolve) => setTimeout(resolve, 0));

			expect(session.status).toBe("error");
			expect(session.state.errorMessage).toBe("daemon unavailable");
			expect(session.state.messages).toMatchObject([{ role: "assistant", errorMessage: "daemon unavailable" }]);

			session.close();
		} finally {
			globalThis.WebSocket = originalWebSocket;
			globalThis.fetch = originalFetch;
		}
	});

	it("surfaces structured server errors from stop requests", async () => {
		FakeWebSocket.instances = [];
		const originalWebSocket = globalThis.WebSocket;
		const originalFetch = globalThis.fetch;
		globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
		globalThis.fetch = (async () =>
			({
				ok: false,
				status: 500,
				statusText: "Internal Server Error",
				json: async () => ({ error: "stop failed" }),
			}) as Response) as typeof fetch;
		try {
			const session = new RemotePiAgentSession("workspace-1", "session-1", "http://localhost", history, models);

			await expect(session.stop()).rejects.toThrow("stop failed");

			expect(session.status).toBe("error");
			expect(session.state.errorMessage).toBe("stop failed");
			expect(session.state.messages).toMatchObject([{ role: "assistant", errorMessage: "stop failed" }]);

			session.close();
		} finally {
			globalThis.WebSocket = originalWebSocket;
			globalThis.fetch = originalFetch;
		}
	});

	it("surfaces structured server errors from model selection without changing the local model", async () => {
		FakeWebSocket.instances = [];
		const originalWebSocket = globalThis.WebSocket;
		const originalFetch = globalThis.fetch;
		globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
		globalThis.fetch = (async () =>
			({
				ok: false,
				status: 500,
				statusText: "Internal Server Error",
				json: async () => ({ error: "model switch failed" }),
			}) as Response) as typeof fetch;
		try {
			const session = new RemotePiAgentSession("workspace-1", "session-1", "http://localhost", history, models);

			await expect(session.setModel({ provider: "test-provider", id: "next-model" })).rejects.toThrow(
				"model switch failed",
			);

			expect(session.state.model.id).toBe("test-model");
			expect(session.status).toBe("error");
			expect(session.state.errorMessage).toBe("model switch failed");
			expect(session.state.messages).toMatchObject([{ role: "assistant", errorMessage: "model switch failed" }]);

			session.close();
		} finally {
			globalThis.WebSocket = originalWebSocket;
			globalThis.fetch = originalFetch;
		}
	});

	it("replays pending artifact tool completions after the assistant tool call arrives", () => {
		FakeWebSocket.instances = [];
		const originalWebSocket = globalThis.WebSocket;
		globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
		try {
			const session = new RemotePiAgentSession("workspace-1", "session-1", "http://localhost", history, models);
			const executed: Array<{ id: string; args: unknown }> = [];
			const artifactTool = {
				label: "Artifacts",
				name: "artifacts",
				description: "Artifacts",
				parameters: {},
				execute: async (toolCallId: string, args: unknown) => {
					executed.push({ id: toolCallId, args });
					return { content: [{ type: "text", text: "created" }], details: undefined };
				},
			} as unknown as AgentTool;
			session.state.tools = [artifactTool];
			const socket = FakeWebSocket.instances[0];
			if (!socket) throw new Error("Expected websocket");

			socket.emit({
				type: "agent_event",
				sessionId: "session-1",
				status: "streaming",
				event: {
					type: "tool_execution_end",
					toolCallId: "tool-2",
					toolName: "artifacts",
					result: { content: [{ type: "text", text: "created" }] },
					isError: false,
				},
			});
			expect(executed).toEqual([]);

			socket.emit({
				type: "agent_event",
				sessionId: "session-1",
				status: "streaming",
				event: { type: "message_end", message: assistantMessageWithToolCall("artifacts", "tool-2") },
			});

			expect(executed).toEqual([
				{
					id: "tool-2",
					args: { command: "create", filename: "demo.html", content: "<h1>Demo</h1>" },
				},
			]);

			session.close();
		} finally {
			globalThis.WebSocket = originalWebSocket;
		}
	});
});

describe("remote artifact event helpers", () => {
	it("detects successful artifact tool completions", () => {
		const event: DaemonEvent = {
			type: "agent_event",
			sessionId: "session-1",
			status: "streaming",
			event: {
				type: "tool_execution_end",
				toolCallId: "tool-1",
				toolName: "artifacts",
				result: { content: [{ type: "text", text: "ok" }] },
				isError: false,
			},
		};

		expect(getSuccessfulArtifactToolEnd(event)).toEqual({ toolCallId: "tool-1" });
	});

	it("ignores failed or non-artifact tool completions", () => {
		const event: DaemonEvent = {
			type: "agent_event",
			sessionId: "session-1",
			status: "streaming",
			event: {
				type: "tool_execution_end",
				toolCallId: "tool-1",
				toolName: "write",
				result: { content: [{ type: "text", text: "ok" }] },
				isError: false,
			},
		};

		expect(getSuccessfulArtifactToolEnd(event)).toBeUndefined();
	});

	it("finds matching assistant artifact tool calls", () => {
		const toolCall = findArtifactToolCall(
			[assistantMessageWithToolCall("write", "tool-1"), assistantMessageWithToolCall("artifacts", "tool-2")],
			"tool-2",
		);

		expect(toolCall).toMatchObject({
			id: "tool-2",
			name: "artifacts",
			arguments: { command: "create", filename: "demo.html" },
		});
	});
});
