import { SessionManager } from "@earendil-works/pi-coding-agent";
import type { SessionStatus, SessionSummary, Workspace } from "../shared/types.js";

export async function listSessionSummaries(
	workspace: Workspace,
	sessionDir: string | undefined,
	archivedSessionIds: Set<string>,
	statusForSession: (sessionId: string) => SessionStatus = () => "idle",
): Promise<SessionSummary[]> {
	const sessions = await SessionManager.list(workspace.path, sessionDir);
	return sessions.map((session) => ({
		id: session.id,
		workspaceId: workspace.id,
		title: session.name || session.firstMessage || "Untitled session",
		path: session.path,
		status: statusForSession(session.id),
		model: undefined,
		updatedAt: session.modified.toISOString(),
		archived: archivedSessionIds.has(session.id),
	}));
}
