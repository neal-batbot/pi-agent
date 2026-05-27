import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { getWorkspaceGitDiff } from "../src/server/git-diff.js";
import type { Workspace } from "../src/shared/types.js";

function git(cwd: string, args: string[]): void {
	execFileSync("git", args, { cwd, stdio: "ignore" });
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
