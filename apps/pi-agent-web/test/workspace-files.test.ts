import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { listWorkspaceFiles } from "../src/server/workspace-files.js";
import type { Workspace } from "../src/shared/types.js";

describe("workspace files", () => {
	it("returns a stable top-level workbench file list without heavy generated entries", async () => {
		const dir = await mkdtemp(join(tmpdir(), "pi-agent-web-workspace-files-"));
		await mkdir(join(dir, "src"));
		await mkdir(join(dir, "node_modules"));
		await mkdir(join(dir, ".git"));
		await mkdir(join(dir, "dist"));
		await writeFile(join(dir, "README.md"), "# Demo\n");
		await writeFile(join(dir, "debug.log"), "noise\n");
		await writeFile(join(dir, "package.json"), "{}\n");
		const workspace: Workspace = {
			id: "workspace-1",
			projectId: "project-1",
			name: "Workspace",
			path: dir,
			isGit: false,
			isWorktree: false,
		};

		const files = await listWorkspaceFiles(workspace);

		expect(files).toEqual([
			expect.objectContaining({ name: "src", kind: "directory" }),
			expect.objectContaining({ name: "package.json", kind: "file" }),
			expect.objectContaining({ name: "README.md", kind: "file" }),
		]);
		expect(files.map((file) => file.name)).not.toEqual(
			expect.arrayContaining([".git", "dist", "node_modules", "debug.log"]),
		);
	});
});
