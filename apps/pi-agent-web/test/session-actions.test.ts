import { describe, expect, it } from "vitest";
import { runSessionActionRequest } from "../src/client/session-actions.js";
import type { SessionSummary } from "../src/shared/types.js";

describe("session action client helper", () => {
	it("posts a scoped session action request", async () => {
		const calls: Array<{ path: string; init?: RequestInit }> = [];

		await expect(
			runSessionActionRequest({
				action: "stop",
				sessionId: "session-1",
				sessions: [createSession("session-1")],
				workspaceId: "workspace/one",
				post: async (path, init) => {
					calls.push({ path, init });
					return { ok: true };
				},
			}),
		).resolves.toEqual({ status: "completed" });

		expect(calls).toEqual([
			{
				path: "/api/workspaces/workspace%2Fone/sessions/session-1/stop",
				init: { method: "POST" },
			},
		]);
	});

	it("skips when the session is no longer available", async () => {
		const calls: string[] = [];

		await expect(
			runSessionActionRequest({
				action: "abort",
				sessionId: "missing-session",
				sessions: [createSession("session-1")],
				workspaceId: "workspace-1",
				post: async (path) => {
					calls.push(path);
				},
			}),
		).resolves.toEqual({ status: "skipped" });
		expect(calls).toEqual([]);
	});

	it("normalizes request failures for UI audit handling", async () => {
		await expect(
			runSessionActionRequest({
				action: "archive",
				sessionId: "session-1",
				sessions: [createSession("session-1")],
				workspaceId: "workspace-1",
				post: async () => {
					throw new Error("archive unavailable");
				},
			}),
		).resolves.toEqual({
			status: "failed",
			auditTitle: "Session archive failed",
			message: "archive unavailable",
		});
	});
});

function createSession(id: string): SessionSummary {
	return {
		id,
		workspaceId: "workspace-1",
		title: "Session",
		path: "session.jsonl",
		status: "idle",
		updatedAt: "2026-05-31T00:00:00.000Z",
		archived: false,
	};
}
