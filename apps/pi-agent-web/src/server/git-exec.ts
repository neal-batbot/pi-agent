import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * Runs git pinned to the repository the arguments name.
 *
 * Git hooks export GIT_DIR/GIT_INDEX_FILE into their environment, and those
 * variables override `-C <path>` discovery in any child process. When this
 * server (or its tests) runs under a pre-commit hook — the browser e2e smoke
 * does exactly that — an inherited GIT_DIR silently redirects every command
 * at the developer's real repository. Stripping the variables restores the
 * cwd/-C semantics the call sites are written against.
 */
export function execGit(
	args: readonly string[],
	options: { maxBuffer?: number } = {},
): Promise<{ stdout: string; stderr: string }> {
	const env = { ...process.env };
	delete env.GIT_DIR;
	delete env.GIT_WORK_TREE;
	delete env.GIT_INDEX_FILE;
	delete env.GIT_COMMON_DIR;
	return execFileAsync("git", [...args], { ...options, env });
}
