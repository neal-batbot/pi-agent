import { describe, expect, it } from "vitest";
import {
	filteredNavigation,
	matchesQuery,
	sessionArchiveAction,
	sessionMetaText,
} from "../src/client/components/project-nav.js";
import type { Project, SessionSummary, Workspace } from "../src/shared/types.js";

function project(overrides: Partial<Project> = {}): Project {
	return {
		id: "project-1",
		name: "Fixture Project",
		path: "/tmp/fixture-project",
		createdAt: "2026-06-01T10:00:00.000Z",
		updatedAt: "2026-06-01T10:00:00.000Z",
		...overrides,
	};
}

function workspace(overrides: Partial<Workspace> = {}): Workspace {
	return {
		id: "workspace-1",
		projectId: "project-1",
		name: "Fixture Workspace",
		path: "/tmp/fixture-project",
		branch: "main",
		isGit: true,
		isWorktree: false,
		...overrides,
	};
}

function session(overrides: Partial<SessionSummary> = {}): SessionSummary {
	return {
		id: "session-1",
		workspaceId: "workspace-1",
		title: "New session",
		path: "/tmp/fixture-project/.pi/session.jsonl",
		status: "idle",
		model: "openai-codex/gpt-5.3-codex",
		updatedAt: "2026-06-11T12:34:00.000Z",
		archived: false,
		...overrides,
	};
}

describe("matchesQuery", () => {
	it("matches every value when the query is blank or whitespace", () => {
		expect(matchesQuery(["anything"], "")).toBe(true);
		expect(matchesQuery(["anything"], "   ")).toBe(true);
	});

	it("matches case-insensitively across any provided field", () => {
		expect(matchesQuery(["New session", "idle"], "NEW")).toBe(true);
		expect(matchesQuery(["New session", "idle"], "IDLE")).toBe(true);
		expect(matchesQuery(["New session"], "missing")).toBe(false);
	});

	it("trims the query before matching", () => {
		expect(matchesQuery(["New session"], "  session  ")).toBe(true);
	});
});

describe("filteredNavigation", () => {
	const input = {
		projects: [project(), project({ id: "project-2", name: "Other", path: "/srv/other" })],
		workspaces: [workspace(), workspace({ id: "workspace-2", name: "Feature", branch: "feature/login" })],
		sessions: [session(), session({ id: "session-2", title: "Fix tetris bug", status: "streaming" })],
		sidebarQuery: "",
	};

	it("returns everything when the query is empty", () => {
		const result = filteredNavigation(input);
		expect(result.projects).toHaveLength(2);
		expect(result.workspaces).toHaveLength(2);
		expect(result.sessions).toHaveLength(2);
	});

	it("filters sessions across title, status, and model", () => {
		expect(filteredNavigation({ ...input, sidebarQuery: "tetris" }).sessions.map((entry) => entry.id)).toEqual([
			"session-2",
		]);
		expect(filteredNavigation({ ...input, sidebarQuery: "streaming" }).sessions.map((entry) => entry.id)).toEqual([
			"session-2",
		]);
		expect(filteredNavigation({ ...input, sidebarQuery: "gpt-5.3" }).sessions).toHaveLength(2);
	});

	it("filters workspaces across name, path, and branch", () => {
		expect(
			filteredNavigation({ ...input, sidebarQuery: "feature/login" }).workspaces.map((entry) => entry.id),
		).toEqual(["workspace-2"]);
	});

	it("filters projects across name and path", () => {
		expect(filteredNavigation({ ...input, sidebarQuery: "/srv/other" }).projects.map((entry) => entry.id)).toEqual([
			"project-2",
		]);
	});

	it("does not mutate its inputs", () => {
		const before = input.sessions.slice();
		filteredNavigation({ ...input, sidebarQuery: "tetris" });
		expect(input.sessions).toEqual(before);
	});
});

describe("sessionArchiveAction", () => {
	it("maps active sessions to archive and archived sessions to restore", () => {
		expect(sessionArchiveAction({ archived: false })).toBe("archive");
		expect(sessionArchiveAction({ archived: true })).toBe("restore");
	});
});

describe("sessionMetaText", () => {
	it("labels archived sessions as archived regardless of timestamp", () => {
		expect(sessionMetaText({ archived: true, updatedAt: "2026-06-11T12:34:00.000Z" })).toBe("archived");
	});

	it("formats valid timestamps into the compact thread date", () => {
		const text = sessionMetaText({ archived: false, updatedAt: "2026-06-11T12:34:00.000Z" });
		expect(text).toContain("Jun");
		expect(text).toContain("11");
		expect(text).toMatch(/\d{2}:\d{2}/);
	});

	it("falls back to the raw value when the timestamp is unparsable", () => {
		expect(sessionMetaText({ archived: false, updatedAt: "not-a-date" })).toBe("not-a-date");
	});
});
