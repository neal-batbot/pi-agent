import type { DaemonEvent, SessionSummary, Workspace } from "../shared/types.js";
import type { PersistedSelection } from "./shell-state.js";

export interface ProjectSelectionStart {
	interruptedPrompt: string;
	selectedProjectId: string;
	selectedSessionId: string;
	sessionHydrating: boolean;
}

export interface WorkspaceSelectionStart {
	interruptedPrompt: string;
	selectedSessionId: string;
	selectedWorkspaceId: string;
	sessionHydrating: boolean;
}

export interface SessionSelectionStart {
	events: DaemonEvent[];
	interruptedPrompt: string;
	selectedSessionId: string;
	sessionHydrating: boolean;
}

export function startProjectSelection(projectId: string): ProjectSelectionStart {
	return {
		interruptedPrompt: "",
		selectedProjectId: projectId,
		selectedSessionId: "",
		sessionHydrating: true,
	};
}

export function startWorkspaceSelection(workspaceId: string): WorkspaceSelectionStart {
	return {
		interruptedPrompt: "",
		selectedSessionId: "",
		selectedWorkspaceId: workspaceId,
		sessionHydrating: true,
	};
}

export function startSessionSelection(sessionId: string): SessionSelectionStart {
	return {
		events: [],
		interruptedPrompt: "",
		selectedSessionId: sessionId,
		sessionHydrating: Boolean(sessionId),
	};
}

export function preferredWorkspace(
	workspaces: readonly Workspace[],
	preferred: PersistedSelection,
): Workspace | undefined {
	return workspaces.find((candidate) => candidate.id === preferred.workspaceId) || workspaces[0];
}

export function preferredSession(
	sessions: readonly SessionSummary[],
	preferred: PersistedSelection,
): SessionSummary | undefined {
	return sessions.find((candidate) => candidate.id === preferred.sessionId) || sessions[0];
}
