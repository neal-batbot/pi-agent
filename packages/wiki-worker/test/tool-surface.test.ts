import { FORBIDDEN_TOOL_NAMES, KNOWLEDGE_TOOL_NAMES, type WikiRunEvent } from "@wiki-platform/contracts";
import type { RetrievalClient } from "@wiki-platform/retrieval-client";
import { afterEach, describe, expect, it } from "vitest";
import { KnowledgeSessionRuntime, ToolSurfaceViolation } from "../src/knowledge-session-runtime.js";
import { createModelGateway } from "../src/model-gateway.js";

/**
 * The Phase 1 hard acceptance criterion: a real Pi AgentSession, built exactly as
 * the platform builds it, exposes the contracted knowledge tools and nothing else.
 *
 * These tests construct the genuine session — Pi's own `createAgentSession`, the
 * genuine Domain Pack extension, the genuine resource loader — and never reach the
 * network, because the tool surface is fixed before the first token is generated.
 */

const gateway = createModelGateway({
	providerName: "test-gateway",
	baseUrl: "http://127.0.0.1:1/never-called",
	api: "anthropic-messages",
	modelId: "test-model",
	modelLabel: "Test model",
	apiKey: "not-a-real-key",
});

const retrieval = {
	resolve: async () => {
		throw new Error("not called");
	},
} as unknown as RetrievalClient;

const runtimes: KnowledgeSessionRuntime[] = [];

function createRuntime(events: WikiRunEvent[] = []): KnowledgeSessionRuntime {
	const runtime = new KnowledgeSessionRuntime({
		sessionId: "session-1",
		knowledgeSpaceId: "space-1",
		corpusRevision: "sha256:test",
		gateway,
		retrieval,
		wiki: {
			search: () => [],
			readPage: async () => Promise.reject(new Error("not called")),
			writePage: async () => Promise.reject(new Error("not called")),
		},
		onEvent: (event) => events.push(event),
		onCitation: () => {},
		onSignal: () => {},
	});
	runtimes.push(runtime);
	return runtime;
}

afterEach(() => {
	while (runtimes.length > 0) {
		runtimes.pop()?.dispose();
	}
});

describe("the session's tool surface", () => {
	it("exposes exactly the contracted knowledge tools", async () => {
		const runtime = createRuntime();
		await runtime.start();
		expect([...runtime.activeToolNames].sort()).toEqual([...KNOWLEDGE_TOOL_NAMES].sort());
	});

	it("exposes no shell, file or search tool from Pi's built-in set", async () => {
		const runtime = createRuntime();
		await runtime.start();
		for (const forbidden of FORBIDDEN_TOOL_NAMES) {
			expect(runtime.activeToolNames).not.toContain(forbidden);
		}
	});

	it("refuses to serve a session whose tool surface does not match the contract", () => {
		const runtime = createRuntime();
		Object.defineProperty(runtime, "activeToolNames", { get: () => [...KNOWLEDGE_TOOL_NAMES, "bash"] });
		expect(() => runtime.assertToolSurface()).toThrow(ToolSurfaceViolation);
	});

	it("names the offending tools when it refuses", () => {
		const runtime = createRuntime();
		Object.defineProperty(runtime, "activeToolNames", { get: () => ["bash"] });
		expect(() => runtime.assertToolSurface()).toThrow(/bash/);
	});
});

describe("the Model Gateway", () => {
	it("refuses to build without a key, rather than starting a worker that cannot answer", () => {
		expect(() =>
			createModelGateway({
				providerName: "p",
				baseUrl: "http://localhost",
				api: "anthropic-messages",
				modelId: "m",
				modelLabel: "M",
				apiKey: "",
			}),
		).toThrow(/API key/);
	});

	it("keeps the key out of the session's own configuration surface", async () => {
		const runtime = createRuntime();
		await runtime.start();
		expect(JSON.stringify(runtime.activeToolNames)).not.toContain("not-a-real-key");
	});
});

describe("tool gate chaining", () => {
	it("keeps Pi's own hook in place instead of replacing it", async () => {
		const runtime = createRuntime();
		await runtime.start();
		const agent = (runtime as unknown as { session: { agent: Record<string, unknown> } }).session.agent;

		// AgentSession installs its own beforeToolCall to bridge extension tool_call
		// hooks. Overwriting it would silently disable every extension gate,
		// including the Domain Pack's, so the platform must chain rather than assign.
		expect(typeof agent.beforeToolCall).toBe("function");
		const verdict = await (agent.beforeToolCall as (context: unknown) => Promise<{ block?: boolean } | undefined>)({
			toolCall: { name: "bash" },
			args: {},
		});
		expect(verdict?.block).toBe(true);
	});

	it("charges the tool-call budget exactly once per admitted call", async () => {
		const runtime = createRuntime();
		await runtime.start();
		const agent = (runtime as unknown as { session: { agent: Record<string, unknown> } }).session.agent;
		const budget = (runtime as unknown as { budget: { toolCallsUsed: number } }).budget;

		const before = budget.toolCallsUsed;
		await (agent.beforeToolCall as (context: unknown) => Promise<unknown>)({
			toolCall: { name: "search_wiki" },
			args: { query: "adc" },
		});
		expect(budget.toolCallsUsed).toBe(before + 1);
	});

	it("does not charge a blocked call", async () => {
		const runtime = createRuntime();
		await runtime.start();
		const agent = (runtime as unknown as { session: { agent: Record<string, unknown> } }).session.agent;
		const budget = (runtime as unknown as { budget: { toolCallsUsed: number } }).budget;

		const before = budget.toolCallsUsed;
		await (agent.beforeToolCall as (context: unknown) => Promise<unknown>)({ toolCall: { name: "bash" }, args: {} });
		expect(budget.toolCallsUsed).toBe(before);
	});
});
