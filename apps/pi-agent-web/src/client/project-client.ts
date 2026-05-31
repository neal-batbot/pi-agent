import type { Project } from "../shared/types.js";
import { api } from "./api.js";
import { errorMessage } from "./workbench-audit.js";

type ProjectPost = (path: string, init?: RequestInit) => Promise<unknown>;

export type ProjectMutationResult =
	| { status: "completed" }
	| { message: string; status: "failed" }
	| { status: "skipped" };

export function projectNameFromPath(path: string): string {
	const trimmed = path.trim();
	return trimmed.split(/[\\/]/).filter(Boolean).at(-1) || trimmed;
}

export function shouldClearShellForDeletedProject(selectedProjectId: string, deletedProjectId: string): boolean {
	return selectedProjectId === deletedProjectId;
}

export function projectDeleteTrustText(project: Pick<Project, "name">): string {
	return `Delete project ${project.name} from Pi Agent Web? Sessions on disk are not deleted.`;
}

export async function createProjectRequest(options: {
	path: string;
	post?: ProjectPost;
}): Promise<ProjectMutationResult> {
	const path = options.path.trim();
	if (!path) return { status: "skipped" };
	const post = options.post || ((requestPath: string, init?: RequestInit) => api<unknown>(requestPath, init));
	try {
		await post("/api/projects", {
			method: "POST",
			body: JSON.stringify({ path, name: projectNameFromPath(path) }),
		});
		return { status: "completed" };
	} catch (error) {
		return { status: "failed", message: errorMessage(error) };
	}
}

export async function deleteProjectRequest(options: {
	projectId: string;
	post?: ProjectPost;
}): Promise<ProjectMutationResult> {
	const post = options.post || ((requestPath: string, init?: RequestInit) => api<unknown>(requestPath, init));
	try {
		await post(`/api/projects/${encodeURIComponent(options.projectId)}`, { method: "DELETE" });
		return { status: "completed" };
	} catch (error) {
		return { status: "failed", message: errorMessage(error) };
	}
}
