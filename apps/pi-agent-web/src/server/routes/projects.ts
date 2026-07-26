import type { Project, Workspace } from "../../shared/types.js";
import { type ApiRequestContext, decodePathSegment, notFound, readJson, sendJson } from "../http.js";
import type { ProjectStore } from "../project-store.js";
import { discoverWorkspaces } from "../workspace-discovery.js";

export interface ProjectLookup {
	listAllWorkspaces(): Promise<Workspace[]>;
	findProject(projectId: string): Promise<Project | undefined>;
	findWorkspace(workspaceId: string): Promise<Workspace | undefined>;
}

export function createProjectLookup(projectStore: ProjectStore): ProjectLookup {
	const lookup: ProjectLookup = {
		async listAllWorkspaces() {
			const projects = await projectStore.list();
			const nested = await Promise.all(projects.map((project) => discoverWorkspaces(project)));
			return nested.flat();
		},
		async findProject(projectId: string) {
			return (await projectStore.list()).find((project) => project.id === projectId);
		},
		async findWorkspace(workspaceId: string) {
			return (await lookup.listAllWorkspaces()).find((workspace) => workspace.id === workspaceId);
		},
	};
	return lookup;
}

export async function handleProjectRoutes(
	{ request, response, url, segments, method }: ApiRequestContext,
	projectStore: ProjectStore,
	lookup: ProjectLookup,
): Promise<boolean> {
	if (method === "GET" && url.pathname === "/api/projects") {
		sendJson(response, 200, { projects: await projectStore.list() });
		return true;
	}
	if (method === "POST" && url.pathname === "/api/projects") {
		const body = await readJson(request);
		sendJson(response, 201, {
			project: await projectStore.create({ name: String(body.name || ""), path: String(body.path || "") }),
		});
		return true;
	}
	if (method === "DELETE" && segments[0] === "api" && segments[1] === "projects") {
		const projectId = decodePathSegment(segments[2]);
		const project = projectId ? await lookup.findProject(projectId) : undefined;
		if (!projectId || !project) {
			notFound(response);
			return true;
		}
		await projectStore.delete(projectId);
		sendJson(response, 200, { ok: true });
		return true;
	}
	if (method === "GET" && segments[0] === "api" && segments[1] === "projects" && segments[3] === "workspaces") {
		const projectId = decodePathSegment(segments[2]);
		const project = projectId ? await lookup.findProject(projectId) : undefined;
		if (!project) {
			notFound(response);
			return true;
		}
		sendJson(response, 200, { workspaces: await discoverWorkspaces(project) });
		return true;
	}
	return false;
}
