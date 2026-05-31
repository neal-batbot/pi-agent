import { describe, expect, it } from "vitest";
import {
	applyInterruptedRunResumed,
	createSessionRequest,
	resumeInterruptedRunRequest,
	resumeInterruptedRunTrustText,
} from "../src/client/session-lifecycle-client.js";
import type { SessionSummary } from "../src/shared/types.js";

describe("session lifecycle client helpers", () => {
	it("creates sessions through the scoped workspace endpoint", async () => {
		const calls: Array<{ path: string; init?: RequestInit }> = [];
		const session = createSession("session-1");

		await expect(
			createSessionRequest({
				workspaceId: "workspace/one",
				title: "Draft run",
				post: async (path, init) => {
					calls.push({ path, init });
					return { session };
				},
			}),
		).resolves.toEqual({ status: "completed", session });

		expect(calls).toEqual([
			{
				path: "/api/workspaces/workspace%2Fone/sessions",
				init: { method: "POST", body: JSON.stringify({ title: "Draft run" }) },
			},
		]);
	});

	it("skips session creation without workspace ownership", async () => {
		const calls: string[] = [];

		await expect(
			createSessionRequest({
				workspaceId: "",
				post: async (path) => {
					calls.push(path);
					return { session: createSession("session-1") };
				},
			}),
		).resolves.toEqual({ status: "skipped" });
		expect(calls).toEqual([]);
	});

	it("normalizes session creation failures", async () => {
		await expect(
			createSessionRequest({
				workspaceId: "workspace-1",
				post: async () => {
					throw new Error("session store unavailable");
				},
			}),
		).resolves.toEqual({ status: "failed", message: "session store unavailable" });
	});

	it("posts resume requests through the scoped session endpoint", async () => {
		const calls: Array<{ path: string; init?: RequestInit }> = [];

		await expect(
			resumeInterruptedRunRequest({
				workspaceId: "workspace/one",
				sessionId: "session-1",
				post: async (path, init) => {
					calls.push({ path, init });
					return {};
				},
			}),
		).resolves.toEqual({ status: "completed" });

		expect(calls).toEqual([
			{
				path: "/api/workspaces/workspace%2Fone/sessions/session-1/resume-interrupted",
				init: { method: "POST" },
			},
		]);
	});

	it("skips resume requests without complete ownership", async () => {
		const calls: string[] = [];

		await expect(
			resumeInterruptedRunRequest({
				workspaceId: "",
				sessionId: "session-1",
				post: async (path) => {
					calls.push(path);
				},
			}),
		).resolves.toEqual({ status: "skipped" });
		expect(calls).toEqual([]);
	});

	it("normalizes resume failures for workbench audit handling", async () => {
		await expect(
			resumeInterruptedRunRequest({
				workspaceId: "workspace-1",
				sessionId: "session-1",
				post: async () => {
					throw new Error("runtime unavailable");
				},
			}),
		).resolves.toEqual({
			status: "failed",
			auditTitle: "Resume interrupted run failed",
			message: "runtime unavailable",
		});
	});

	it("centralizes resume trust text and local session status updates", () => {
		expect(resumeInterruptedRunTrustText("continue writing")).toBe("Resume interrupted run?\n\ncontinue writing");
		expect(applyInterruptedRunResumed([createSession("session-1"), createSession("session-2")], "session-2")).toEqual(
			[createSession("session-1"), { ...createSession("session-2"), status: "streaming" }],
		);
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
