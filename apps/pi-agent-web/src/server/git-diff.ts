import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Workspace, WorkspaceGitDiff, WorkspaceGitDiffFile } from "../shared/types.js";
import { getWorkspaceGitStatus } from "./git-status.js";

const execFileAsync = promisify(execFile);
const MAX_DIFF_FILES = 12;
const MAX_DIFF_BYTES = 12_000;
const GIT_MAX_BUFFER = 5_000_000;

function mapStatus(rawStatus: string): WorkspaceGitDiffFile["status"] {
	if (rawStatus.startsWith("A")) return "added";
	if (rawStatus.startsWith("M")) return "modified";
	if (rawStatus.startsWith("D")) return "deleted";
	if (rawStatus.startsWith("R")) return "renamed";
	if (rawStatus.startsWith("C")) return "copied";
	if (rawStatus === "??") return "untracked";
	return "unknown";
}

function parseNumstat(stdout: string): Map<string, { additions: number; deletions: number }> {
	const stats = new Map<string, { additions: number; deletions: number }>();
	for (const line of stdout.split("\n")) {
		const [additions, deletions, ...pathParts] = line.split("\t");
		const path = pathParts.join("\t");
		if (!path) continue;
		stats.set(path, {
			additions: additions === "-" ? 0 : Number(additions || 0),
			deletions: deletions === "-" ? 0 : Number(deletions || 0),
		});
	}
	return stats;
}

function parseNameStatus(stdout: string): Array<{ path: string; status: WorkspaceGitDiffFile["status"] }> {
	return stdout
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean)
		.map((line) => {
			const [rawStatus, ...paths] = line.split(/\s+/);
			return {
				path: paths.at(-1) || "",
				status: mapStatus(rawStatus || ""),
			};
		})
		.filter((entry) => entry.path.length > 0);
}

async function readDiffForPath(
	workspace: Workspace,
	path: string,
	status: WorkspaceGitDiffFile["status"],
): Promise<string> {
	if (status === "untracked") return "Untracked file";
	try {
		const { stdout } = await execFileAsync("git", ["-C", workspace.path, "diff", "--", path], {
			maxBuffer: GIT_MAX_BUFFER,
		});
		return stdout.length > MAX_DIFF_BYTES ? `${stdout.slice(0, MAX_DIFF_BYTES)}\n... diff truncated ...` : stdout;
	} catch (error) {
		return `Diff unavailable: ${error instanceof Error ? error.message : String(error)}`;
	}
}

export async function getWorkspaceGitDiff(workspace: Workspace): Promise<WorkspaceGitDiff> {
	if (!workspace.isGit) {
		return { available: false, files: [], error: "Not a git workspace" };
	}
	try {
		const [{ stdout: nameStatusOutput }, { stdout: numstatOutput }, status] = await Promise.all([
			execFileAsync("git", ["-C", workspace.path, "status", "--short"], { maxBuffer: GIT_MAX_BUFFER }),
			execFileAsync("git", ["-C", workspace.path, "diff", "--numstat"], { maxBuffer: GIT_MAX_BUFFER }),
			getWorkspaceGitStatus(workspace),
		]);
		const stats = parseNumstat(numstatOutput);
		const files = await Promise.all(
			parseNameStatus(nameStatusOutput)
				.slice(0, MAX_DIFF_FILES)
				.map(async (entry) => {
					const fileStats = stats.get(entry.path) ?? { additions: 0, deletions: 0 };
					return {
						path: entry.path,
						status: entry.status,
						additions: fileStats.additions,
						deletions: fileStats.deletions,
						diff: await readDiffForPath(workspace, entry.path, entry.status),
					};
				}),
		);
		return { available: true, branch: status.branch, files };
	} catch (error) {
		return {
			available: false,
			files: [],
			error: error instanceof Error ? error.message : String(error),
		};
	}
}
