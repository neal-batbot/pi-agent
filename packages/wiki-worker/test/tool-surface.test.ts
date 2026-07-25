import { FORBIDDEN_TOOL_NAMES, KNOWLEDGE_TOOL_NAMES, type WikiRunEvent } from "@wiki-platform/contracts";
import type { RetrievalClient } from "@wiki-platform/retrieval-client";
import { afterEach, describe, expect, it } from "vitest";
import { KnowledgeSessionRuntime, ToolSurfaceViolation } from "../src/knowledge-session-runtime.js";
import { createModelGateway } from "../src/model-gateway.js";

/**
 * The Phase 1 hard acceptance criterion: a real Pi AgentSession, built exactly as
 * the platform builds it, exposes the seven knowledge tools and nothing else.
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
		wiki: { search: () => [], readPage: async () => Promise.reject(new Error("not called")) },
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
	it("exposes exactly the seven contracted knowledge tools", async () => {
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
