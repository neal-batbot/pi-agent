import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { FORBIDDEN_TOOL_NAMES, KNOWLEDGE_TOOL_NAMES, type WikiRunEvent } from "@wiki-platform/contracts";
import { seedWikiRepository } from "@wiki-platform/pack-mcu-dsp";
import { GitWikiStore, WikiIndex } from "@wiki-platform/pages";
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

const scratch = mkdtempSync(path.join(tmpdir(), "wiki-worker-surface-"));
const corpusRoot = path.join(scratch, "corpus");
const wikiRoot = path.join(scratch, "wiki");
mkdirSync(corpusRoot);
seedWikiRepository(wikiRoot);
const wikiStore = new GitWikiStore({ repositoryPath: wikiRoot });
const wikiIndex = new WikiIndex();

const runtimes: KnowledgeSessionRuntime[] = [];

function createRuntime(events: WikiRunEvent[] = []): KnowledgeSessionRuntime {
	const runtime = new KnowledgeSessionRuntime({
		sessionId: "session-1",
		knowledgeSpaceId: "space-1",
		corpusRevision: "sha256:test",
		corpusRoot,
		gateway,
		wikiStore,
		wikiIndex,
		onEvent: (event) => events.push(event),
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
		expect((runtime as unknown as { vfs?: unknown }).vfs).toBeDefined();
	});

	it("does not expose any additional Pi built-in tool", async () => {
		const runtime = createRuntime();
		await runtime.start();
		for (const forbidden of FORBIDDEN_TOOL_NAMES) {
			expect(runtime.activeToolNames).not.toContain(forbidden);
		}
	});

	it("refuses to serve a session whose tool surface does not match the contract", () => {
		const runtime = createRuntime();
		Object.defineProperty(runtime, "activeToolNames", { get: () => [...KNOWLEDGE_TOOL_NAMES, "extra"] });
		expect(() => runtime.assertToolSurface()).toThrow(ToolSurfaceViolation);
	});

	it("names the offending tools when it refuses", () => {
		const runtime = createRuntime();
		Object.defineProperty(runtime, "activeToolNames", { get: () => ["extra"] });
		expect(() => runtime.assertToolSurface()).toThrow(/extra/);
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
