import type { SessionSummary } from "../shared/types.js";
import { api } from "./api.js";
import { createScopedSessionPaths } from "./remote-session.js";
import { errorMessage } from "./workbench-audit.js";

export type SessionAction = "abort" | "stop" | "archive" | "restore";

type SessionActionPost = (path: string, init?: RequestInit) => Promise<unknown>;

export type SessionActionResult =
	| { status: "completed" }
	| { status: "skipped" }
	| { auditTitle: string; message: string; status: "failed" };

export async function runSessionActionRequest(options: {
	action: SessionAction;
	sessionId: string;
	sessions: readonly SessionSummary[];
	workspaceId: string;
	post?: SessionActionPost;
}): Promise<SessionActionResult> {
	const session = options.sessions.find((candidate) => candidate.id === options.sessionId);
	if (!session) return { status: "skipped" };
	const post = options.post || ((path: string, init?: RequestInit) => api<unknown>(path, init));
	const paths = createScopedSessionPaths(options.workspaceId, session.id);
	try {
		await post(paths[options.action], { method: "POST" });
		return { status: "completed" };
	} catch (error) {
		return {
			status: "failed",
			auditTitle: `Session ${options.action} failed`,
			message: errorMessage(error),
		};
	}
}
