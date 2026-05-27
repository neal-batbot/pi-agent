import { readdir } from "node:fs/promises";
import { join } from "node:path";
import type { Workspace } from "../shared/types.js";

export interface WorkspaceFileEntry {
	name: string;
	path: string;
	kind: "file" | "directory";
}

export async function listWorkspaceFiles(workspace: Workspace, limit = 80): Promise<WorkspaceFileEntry[]> {
	const entries = await readdir(workspace.path, { withFileTypes: true });
	return entries
		.filter((entry) => !entry.name.startsWith(".git"))
		.slice(0, limit)
		.map((entry) => ({
			name: entry.name,
			path: join(workspace.path, entry.name),
			kind: entry.isDirectory() ? "directory" : "file",
		}));
}
