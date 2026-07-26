import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { getWorkspaceGitDiff } from "../src/server/git-diff.js";
import type { Workspace } from "../src/shared/types.js";

/**
 * Runs git against the temp fixture only. Git hooks export GIT_DIR and
 * GIT_INDEX_FILE into their environment; if this test runs under a pre-commit
 * hook and inherits them, `git init` re-initializes the REAL repository as
 * bare and `git config` writes into its config. Stripping the variables pins
 * every command to `cwd`.
 */
function git(cwd: string, args: string[]): void {
	const env = { ...process.env };
	delete env.GIT_DIR;
	delete env.GIT_WORK_TREE;
	delete env.GIT_INDEX_FILE;
	delete env.GIT_COMMON_DIR;
	execFileSync("git", args, { cwd, stdio: "ignore", env });
}

describe("git diff", () => {
	it("summarizes changed and untracked files", async () => {
		const dir = await mkdtemp(join(tmpdir(), "pi-agent-web-git-diff-"));
		const workspace: Workspace = {
			id: "workspace-1",
			projectId: "project-1",
			name: "Repo",
			path: dir,
			branch: "main",
			isGit: true,
			isWorktree: true,
		};

		try {
			git(dir, ["init"]);
			git(dir, ["config", "user.email", "pi-agent-web@example.local"]);
			git(dir, ["config", "user.name", "Pi Agent Web"]);
			await writeFile(join(dir, "tracked.txt"), "before\n");
			git(dir, ["add", "tracked.txt"]);
			git(dir, ["commit", "-m", "initial"]);
			await writeFile(join(dir, "tracked.txt"), "before\nafter\n");
			await writeFile(join(dir, "new.txt"), "new\n");

			const diff = await getWorkspaceGitDiff(workspace);

			expect(diff.available).toBe(true);
			expect(diff.files).toEqual([
				expect.objectContaining({
					path: "tracked.txt",
					status: "modified",
					additions: 1,
					deletions: 0,
				}),
				expect.objectContaining({
					path: "new.txt",
					status: "untracked",
					diff: "Untracked file",
				}),
			]);
			expect(diff.files[0]?.diff).toContain("+after");
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});
});
