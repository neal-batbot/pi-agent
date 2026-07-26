import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AssistantMessage, Message } from "@earendil-works/pi-ai";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readSessionHistory } from "../src/server/session-history.js";
import type { SessionSummary, Workspace } from "../src/shared/types.js";

function createWorkspace(path: string): Workspace {
	return {
		id: "workspace-1",
		projectId: "project-1",
		name: "Workspace",
		path,
		isGit: false,
		isWorktree: false,
	};
}

function createSummary(workspace: Workspace, manager: SessionManager): SessionSummary {
	const filePath = manager.getSessionFile();
	if (!filePath) {
		throw new Error("Session manager did not create a file");
	}
	return {
		id: manager.getSessionId(),
		workspaceId: workspace.id,
		title: "Session",
		path: filePath,
		status: "idle",
		updatedAt: "2026-05-26T00:00:00.000Z",
		archived: false,
	};
}

describe("session history", () => {
	let dir: string;
	let workspace: Workspace;

	beforeEach(async () => {
		dir = await mkdtemp(join(tmpdir(), "pi-agent-web-history-"));
		workspace = createWorkspace(dir);
	});

	afterEach(async () => {
		await rm(dir, { recursive: true, force: true });
	});

	it("returns no messages for a newly created session", () => {
		const manager = SessionManager.create(workspace.path);
		const summary = createSummary(workspace, manager);

		const history = readSessionHistory(summary, workspace, "idle");

		expect(history).toMatchObject({
			sessionId: summary.id,
			messages: [],
			thinkingLevel: "off",
			status: "idle",
		});
	});

	it("returns persisted user and assistant messages in order", () => {
		const manager = SessionManager.create(workspace.path);
		manager.appendMessage({
			role: "user",
			content: [{ type: "text", text: "Hello" }],
			timestamp: 1,
		} satisfies Message);
		manager.appendMessage({
			role: "assistant",
			content: [{ type: "text", text: "Hi" }],
			api: "anthropic-messages",
			provider: "anthropic",
			model: "claude-3-5-haiku-20241022",
			stopReason: "stop",
			usage: {
				input: 1,
				output: 1,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: 2,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			},
			timestamp: 2,
		} satisfies AssistantMessage);
		const summary = createSummary(workspace, manager);

		const history = readSessionHistory(summary, workspace, "idle");

		expect(history.messages.map((message) => message.role)).toEqual(["user", "assistant"]);
		expect(history.messages[0]).toMatchObject({ role: "user" });
		expect(history.messages[1]).toMatchObject({ role: "assistant", model: "claude-3-5-haiku-20241022" });
	});

	it("returns the latest model selection", () => {
		const manager = SessionManager.create(workspace.path);
		manager.appendModelChange("openai", "gpt-5.4-mini");
		manager.appendMessage({
			role: "user",
			content: [{ type: "text", text: "Use selected model" }],
			timestamp: 1,
		} satisfies Message);
		manager.appendMessage({
			role: "assistant",
			content: [{ type: "text", text: "OK" }],
			api: "openai-codex-responses",
			provider: "openai-codex",
			model: "gpt-5.4-mini",
			stopReason: "stop",
			usage: {
				input: 1,
				output: 1,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: 2,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			},
			timestamp: 2,
		} satisfies AssistantMessage);
		const summary = createSummary(workspace, manager);

		const history = readSessionHistory(summary, workspace, "idle");

		expect(history.model).toEqual({ provider: "openai-codex", id: "gpt-5.4-mini" });
	});

	it("uses Web metadata model selections when JSONL has no flushed model", () => {
		const manager = SessionManager.create(workspace.path);
		const summary = createSummary(workspace, manager);

		const history = readSessionHistory(
			summary,
			workspace,
			"idle",
			{
				provider: "openai-codex",
				id: "gpt-5.3-codex",
			},
			"resume this work",
		);

		expect(history.model).toEqual({ provider: "openai-codex", id: "gpt-5.3-codex" });
		expect(history.interruptedPrompt).toBe("resume this work");
	});
});
