import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import { listSessionSummaries } from "../src/server/session-summaries.js";
import type { Workspace } from "../src/shared/types.js";

describe("session summaries", () => {
	it("maps Pi JSONL metadata to web session summaries", async () => {
		const cwd = await mkdtemp(join(tmpdir(), "pi-agent-web-session-cwd-"));
		const sessionDir = await mkdtemp(join(tmpdir(), "pi-agent-web-sessions-"));
		const manager = SessionManager.create(cwd, sessionDir);
		manager.appendSessionInfo("Investigate startup");
		await writeFile(
			manager.getSessionFile()!,
			[
				JSON.stringify({
					type: "session",
					version: 3,
					id: manager.getSessionId(),
					timestamp: "2026-05-26T00:00:00.000Z",
					cwd,
				}),
				JSON.stringify({
					type: "session_info",
					id: "info-1",
					parentId: null,
					timestamp: "2026-05-26T00:00:01.000Z",
					name: "Investigate startup",
				}),
				"",
			].join("\n"),
			"utf8",
		);
		const workspace: Workspace = {
			id: `project-1:${cwd}`,
			projectId: "project-1",
			name: "repo",
			path: cwd,
			isGit: false,
			isWorktree: false,
		};

		try {
			const summaries = await listSessionSummaries(workspace, sessionDir, new Set());

			expect(summaries).toHaveLength(1);
			expect(summaries[0]).toMatchObject({
				id: manager.getSessionId(),
				workspaceId: workspace.id,
				title: "Investigate startup",
				path: manager.getSessionFile(),
				archived: false,
			});
		} finally {
			await rm(cwd, { recursive: true, force: true });
			await rm(sessionDir, { recursive: true, force: true });
		}
	});

	it("includes Web metadata model selections in session summaries", async () => {
		const cwd = await mkdtemp(join(tmpdir(), "pi-agent-web-session-cwd-"));
		const sessionDir = await mkdtemp(join(tmpdir(), "pi-agent-web-sessions-"));
		const manager = SessionManager.create(cwd, sessionDir);
		const workspace: Workspace = {
			id: `project-1:${cwd}`,
			projectId: "project-1",
			name: "repo",
			path: cwd,
			isGit: false,
			isWorktree: false,
		};

		try {
			await writeFile(
				manager.getSessionFile()!,
				[
					JSON.stringify({
						type: "session",
						version: 3,
						id: manager.getSessionId(),
						timestamp: "2026-05-26T00:00:00.000Z",
						cwd,
					}),
					JSON.stringify({
						type: "session_info",
						id: "info-1",
						parentId: null,
						timestamp: "2026-05-26T00:00:01.000Z",
						name: "Model restore",
					}),
					"",
				].join("\n"),
				"utf8",
			);
			const summaries = await listSessionSummaries(workspace, sessionDir, new Set(), {
				modelForSession: async (sessionId) =>
					sessionId === manager.getSessionId() ? { provider: "openai-codex", id: "gpt-5.3-codex" } : undefined,
				statusForSession: async (sessionId) => (sessionId === manager.getSessionId() ? "streaming" : "idle"),
				updatedAtForSession: async (sessionId) =>
					sessionId === manager.getSessionId() ? "2026-05-26T00:00:03.000Z" : undefined,
			});

			expect(summaries[0]?.model).toBe("openai-codex/gpt-5.3-codex");
			expect(summaries[0]?.status).toBe("streaming");
			expect(summaries[0]?.updatedAt).toBe("2026-05-26T00:00:03.000Z");
		} finally {
			await rm(cwd, { recursive: true, force: true });
			await rm(sessionDir, { recursive: true, force: true });
		}
	});
});
