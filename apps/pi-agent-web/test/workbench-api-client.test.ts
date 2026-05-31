import { describe, expect, it } from "vitest";
import type { WorkspaceFileEntry, WorkspaceGitStatus } from "../src/client/components/workbench-drawer.js";
import {
	loadWorkspaceActivityRequest,
	loadWorkspaceFilesRequest,
	loadWorkspaceGitDiffRequest,
	loadWorkspaceGitStatusRequest,
} from "../src/client/workbench-api-client.js";
import type { WorkbenchEvent, WorkspaceGitDiff } from "../src/shared/types.js";

describe("workbench api client", () => {
	it("loads workspace files from the scoped files endpoint", async () => {
		const calls: string[] = [];
		const files: WorkspaceFileEntry[] = [{ name: "README.md", path: "README.md", kind: "file" }];

		await expect(
			loadWorkspaceFilesRequest({
				workspaceId: "workspace/one",
				get: async (path) => {
					calls.push(path);
					return { files };
				},
			}),
		).resolves.toEqual(files);

		expect(calls).toEqual(["/api/workspaces/workspace%2Fone/files"]);
	});

	it("loads git status and diff from scoped workbench endpoints", async () => {
		const calls: string[] = [];
		const git: WorkspaceGitStatus = { available: true, branch: "main", lines: [" M README.md"] };
		const diff: WorkspaceGitDiff = { available: true, branch: "main", files: [] };
		const get = async (path: string) => {
			calls.push(path);
			if (path.endsWith("/git-status")) return { git };
			return { diff };
		};

		await expect(loadWorkspaceGitStatusRequest({ workspaceId: "workspace/one", get })).resolves.toEqual(git);
		await expect(loadWorkspaceGitDiffRequest({ workspaceId: "workspace/one", get })).resolves.toEqual(diff);

		expect(calls).toEqual(["/api/workspaces/workspace%2Fone/git-status", "/api/workspaces/workspace%2Fone/git-diff"]);
	});

	it("loads persisted workbench activity from the scoped activity endpoint", async () => {
		const calls: string[] = [];
		const events: WorkbenchEvent[] = [
			{
				id: "event-1",
				type: "tool",
				title: "write README.md",
				detail: "updated",
				createdAt: "2026-05-31T00:00:00.000Z",
			},
		];

		await expect(
			loadWorkspaceActivityRequest({
				workspaceId: "workspace/one",
				get: async (path) => {
					calls.push(path);
					return { events };
				},
			}),
		).resolves.toEqual(events);

		expect(calls).toEqual(["/api/workspaces/workspace%2Fone/activity"]);
	});
});
