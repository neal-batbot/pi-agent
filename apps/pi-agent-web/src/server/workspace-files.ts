import { readdir } from "node:fs/promises";
import { join } from "node:path";
import type { Workspace } from "../shared/types.js";

export interface WorkspaceFileEntry {
	name: string;
	path: string;
	kind: "file" | "directory";
}

const HIDDEN_WORKSPACE_ENTRIES = new Set([
	".git",
	".hg",
	".svn",
	".DS_Store",
	"node_modules",
	"dist",
	"build",
	"coverage",
	".turbo",
	".vite",
	".next",
]);

export async function listWorkspaceFiles(workspace: Workspace, limit = 80): Promise<WorkspaceFileEntry[]> {
	const entries = await readdir(workspace.path, { withFileTypes: true });
	return entries
		.filter((entry) => !isHiddenWorkspaceEntry(entry.name))
		.sort((left, right) => {
			if (left.isDirectory() !== right.isDirectory()) return left.isDirectory() ? -1 : 1;
			return left.name.localeCompare(right.name);
		})
		.map((entry): WorkspaceFileEntry => {
			return {
				name: entry.name,
				path: join(workspace.path, entry.name),
				kind: entry.isDirectory() ? "directory" : "file",
			};
		})
		.slice(0, limit);
}

function isHiddenWorkspaceEntry(name: string): boolean {
	return HIDDEN_WORKSPACE_ENTRIES.has(name) || name.endsWith(".log");
}
