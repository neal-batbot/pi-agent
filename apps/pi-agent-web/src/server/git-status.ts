import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Workspace } from "../shared/types.js";

const execFileAsync = promisify(execFile);

export interface WorkspaceGitStatus {
	available: boolean;
	branch?: string;
	lines: string[];
}

export async function getWorkspaceGitStatus(workspace: Workspace): Promise<WorkspaceGitStatus> {
	if (!workspace.isGit) {
		return { available: false, lines: ["Not a git workspace"] };
	}
	try {
		const { stdout } = await execFileAsync("git", ["-C", workspace.path, "status", "--short", "--branch"]);
		const lines = stdout.trim().split("\n").filter(Boolean);
		const branchLine = lines.find((line) => line.startsWith("## "));
		return {
			available: true,
			branch: branchLine?.replace(/^##\s*/, ""),
			lines: lines.length > 0 ? lines : ["Clean working tree"],
		};
	} catch (error) {
		return {
			available: false,
			lines: [error instanceof Error ? error.message : String(error)],
		};
	}
}
