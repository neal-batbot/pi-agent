import { describe, expect, it } from "vitest";
import {
	preferredSession,
	preferredWorkspace,
	startProjectSelection,
	startSessionSelection,
	startWorkspaceSelection,
} from "../src/client/selection-state.js";
import type { SessionSummary, Workspace } from "../src/shared/types.js";

describe("selection state helpers", () => {
	it("clears session ownership when project selection starts", () => {
		expect(startProjectSelection("project-1")).toEqual({
			interruptedPrompt: "",
			selectedProjectId: "project-1",
			selectedSessionId: "",
			sessionHydrating: true,
		});
	});

	it("clears session ownership when workspace selection starts", () => {
		expect(startWorkspaceSelection("workspace-1")).toEqual({
			interruptedPrompt: "",
			selectedSessionId: "",
			selectedWorkspaceId: "workspace-1",
			sessionHydrating: true,
		});
	});

	it("resets live events and hydrates only when a session is selected", () => {
		expect(startSessionSelection("session-1")).toEqual({
			events: [],
			interruptedPrompt: "",
			selectedSessionId: "session-1",
			sessionHydrating: true,
		});
		expect(startSessionSelection("")).toEqual({
			events: [],
			interruptedPrompt: "",
			selectedSessionId: "",
			sessionHydrating: false,
		});
	});

	it("selects preferred workspace and falls back to the first workspace", () => {
		const workspaces = [createWorkspace("workspace-1"), createWorkspace("workspace-2")];

		expect(preferredWorkspace(workspaces, { workspaceId: "workspace-2" })).toEqual(workspaces[1]);
		expect(preferredWorkspace(workspaces, { workspaceId: "missing" })).toEqual(workspaces[0]);
		expect(preferredWorkspace([], { workspaceId: "missing" })).toBeUndefined();
	});

	it("selects preferred session and falls back to the first session", () => {
		const sessions = [createSession("session-1"), createSession("session-2")];

		expect(preferredSession(sessions, { sessionId: "session-2" })).toEqual(sessions[1]);
		expect(preferredSession(sessions, { sessionId: "missing" })).toEqual(sessions[0]);
		expect(preferredSession([], { sessionId: "missing" })).toBeUndefined();
	});
});

function createWorkspace(id: string): Workspace {
	return {
		id,
		projectId: "project-1",
		name: id,
		path: `/workspaces/${id}`,
		isGit: false,
		isWorktree: false,
	};
}

function createSession(id: string): SessionSummary {
	return {
		id,
		workspaceId: "workspace-1",
		title: id,
		path: `/sessions/${id}.jsonl`,
		status: "idle",
		updatedAt: "2026-05-31T00:00:00.000Z",
		archived: false,
	};
}
