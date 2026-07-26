import type { ModelSummary, PluginManifestResponse, Project, SessionSummary, Workspace } from "../shared/types.js";
import { api } from "./api.js";

type ShellApiRequest = (path: string, init?: RequestInit) => Promise<unknown>;

export interface ShellBootstrapData {
	models: ModelSummary[];
	pluginManifestResponse: PluginManifestResponse;
	projects: Project[];
}

export async function loadShellBootstrapRequest(options: { get?: ShellApiRequest } = {}): Promise<ShellBootstrapData> {
	const get = options.get || ((path: string, init?: RequestInit) => api<unknown>(path, init));
	const [{ projects }, pluginManifestResponse, { models }] = await Promise.all([
		get("/api/projects") as Promise<{ projects: Project[] }>,
		get("/api/plugins/manifest") as Promise<PluginManifestResponse>,
		get("/api/models") as Promise<{ models: ModelSummary[] }>,
	]);
	return { projects, pluginManifestResponse, models };
}

export async function loadProjectWorkspacesRequest(options: {
	get?: ShellApiRequest;
	projectId: string;
}): Promise<Workspace[]> {
	const get = options.get || ((path: string, init?: RequestInit) => api<unknown>(path, init));
	const response = (await get(`/api/projects/${encodeURIComponent(options.projectId)}/workspaces`)) as {
		workspaces: Workspace[];
	};
	return response.workspaces;
}

export async function loadWorkspaceSessionsRequest(options: {
	get?: ShellApiRequest;
	workspaceId: string;
}): Promise<SessionSummary[]> {
	const get = options.get || ((path: string, init?: RequestInit) => api<unknown>(path, init));
	const response = (await get(`/api/workspaces/${encodeURIComponent(options.workspaceId)}/sessions`)) as {
		sessions: SessionSummary[];
	};
	return response.sessions;
}
