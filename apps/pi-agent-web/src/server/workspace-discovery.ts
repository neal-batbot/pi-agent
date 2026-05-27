import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { basename } from "node:path";
import { promisify } from "node:util";
import type { Project, Workspace } from "../shared/types.js";

const execFileAsync = promisify(execFile);

function workspaceId(projectId: string, path: string): string {
	const digest = createHash("sha256").update(`${projectId}\0${path}`).digest("hex").slice(0, 16);
	return `${projectId}:workspace-${digest}`;
}

export function parseGitWorktreePorcelain(output: string, projectId: string): Workspace[] {
	const records = output
		.split(/\n\s*\n/)
		.map((record) => record.trim())
		.filter(Boolean);
	return records.flatMap((record) => {
		const fields = new Map<string, string>();
		for (const line of record.split("\n")) {
			const spaceIndex = line.indexOf(" ");
			if (spaceIndex === -1) continue;
			fields.set(line.slice(0, spaceIndex), line.slice(spaceIndex + 1));
		}
		const path = fields.get("worktree");
		if (!path) return [];
		const rawBranch = fields.get("branch");
		const branch = rawBranch?.replace(/^refs\/heads\//, "");
		return [
			{
				id: workspaceId(projectId, path),
				projectId,
				name: basename(path) || path,
				path,
				branch,
				isGit: true,
				isWorktree: true,
			},
		];
	});
}

export async function discoverWorkspaces(project: Project): Promise<Workspace[]> {
	try {
		const { stdout } = await execFileAsync("git", ["-C", project.path, "worktree", "list", "--porcelain"]);
		const workspaces = parseGitWorktreePorcelain(stdout, project.id);
		if (workspaces.length > 0) {
			return workspaces;
		}
	} catch {
		// Non-git directories are first-class projects.
	}

	return [
		{
			id: workspaceId(project.id, project.path),
			projectId: project.id,
			name: basename(project.path) || project.name,
			path: project.path,
			isGit: false,
			isWorktree: false,
		},
	];
}
