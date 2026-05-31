import type { WorkbenchEvent, WorkspaceGitDiff } from "../shared/types.js";
import { api } from "./api.js";
import type { WorkspaceFileEntry, WorkspaceGitStatus } from "./components/workbench-drawer.js";

type WorkbenchApiRequest = (path: string, init?: RequestInit) => Promise<unknown>;

export async function loadWorkspaceFilesRequest(options: {
	get?: WorkbenchApiRequest;
	workspaceId: string;
}): Promise<WorkspaceFileEntry[]> {
	const get = options.get || ((path: string, init?: RequestInit) => api<unknown>(path, init));
	const response = (await get(`/api/workspaces/${encodeURIComponent(options.workspaceId)}/files`)) as {
		files: WorkspaceFileEntry[];
	};
	return response.files;
}

export async function loadWorkspaceGitStatusRequest(options: {
	get?: WorkbenchApiRequest;
	workspaceId: string;
}): Promise<WorkspaceGitStatus> {
	const get = options.get || ((path: string, init?: RequestInit) => api<unknown>(path, init));
	const response = (await get(`/api/workspaces/${encodeURIComponent(options.workspaceId)}/git-status`)) as {
		git: WorkspaceGitStatus;
	};
	return response.git;
}

export async function loadWorkspaceGitDiffRequest(options: {
	get?: WorkbenchApiRequest;
	workspaceId: string;
}): Promise<WorkspaceGitDiff> {
	const get = options.get || ((path: string, init?: RequestInit) => api<unknown>(path, init));
	const response = (await get(`/api/workspaces/${encodeURIComponent(options.workspaceId)}/git-diff`)) as {
		diff: WorkspaceGitDiff;
	};
	return response.diff;
}

export async function loadWorkspaceActivityRequest(options: {
	get?: WorkbenchApiRequest;
	workspaceId: string;
}): Promise<WorkbenchEvent[]> {
	const get = options.get || ((path: string, init?: RequestInit) => api<unknown>(path, init));
	const response = (await get(`/api/workspaces/${encodeURIComponent(options.workspaceId)}/activity`)) as {
		events: WorkbenchEvent[];
	};
	return response.events;
}
