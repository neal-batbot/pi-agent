import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { describe, expect, it } from "vitest";
import { discoverWorkspaces, parseGitWorktreePorcelain } from "../src/server/workspace-discovery.js";
import type { Project } from "../src/shared/types.js";

describe("workspace discovery", () => {
	it("parses git worktree porcelain output", () => {
		const workspaces = parseGitWorktreePorcelain(
			[
				"worktree /repo/main",
				"HEAD abc123",
				"branch refs/heads/main",
				"",
				"worktree /repo/feature",
				"HEAD def456",
				"branch refs/heads/feature/demo",
			].join("\n"),
			"project-1",
		);

		expect(workspaces).toEqual([
			expect.objectContaining({ path: "/repo/main", branch: "main", isGit: true, isWorktree: true }),
			expect.objectContaining({ path: "/repo/feature", branch: "feature/demo", isGit: true, isWorktree: true }),
		]);
		expect(workspaces[0]?.id).not.toContain("/repo/main");
		expect(workspaces[1]?.id).not.toContain("/repo/feature");
		expect(workspaces[0]?.id).toMatch(/^project-1:workspace-[a-f0-9]{16}$/);
	});

	it("falls back to a single non-git workspace", async () => {
		const dir = await mkdtemp(join(tmpdir(), "pi-agent-web-non-git-"));
		const project: Project = {
			id: "project-1",
			name: "Scratch",
			path: dir,
			createdAt: "2026-05-26T00:00:00.000Z",
			updatedAt: "2026-05-26T00:00:00.000Z",
		};

		try {
			const workspaces = await discoverWorkspaces(project);

			expect(workspaces).toEqual([
				expect.objectContaining({
					name: basename(dir),
					path: dir,
					isGit: false,
					isWorktree: false,
				}),
			]);
			expect(workspaces[0]?.id).not.toContain(dir);
			expect(workspaces[0]?.id).toMatch(/^project-1:workspace-[a-f0-9]{16}$/);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});

	it("generates stable opaque ids for the same project path pair", () => {
		const first = parseGitWorktreePorcelain("worktree /repo/main\nHEAD abc123\nbranch refs/heads/main", "project-1");
		const second = parseGitWorktreePorcelain("worktree /repo/main\nHEAD abc123\nbranch refs/heads/main", "project-1");

		expect(first[0]?.id).toBe(second[0]?.id);
	});
});
