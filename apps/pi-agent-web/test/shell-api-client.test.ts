import { describe, expect, it } from "vitest";
import {
	loadProjectWorkspacesRequest,
	loadShellBootstrapRequest,
	loadWorkspaceSessionsRequest,
} from "../src/client/shell-api-client.js";
import type { ModelSummary, PluginManifestResponse, Project, SessionSummary, Workspace } from "../src/shared/types.js";

describe("shell api client", () => {
	it("loads bootstrap data from projects, plugin manifest, and model endpoints", async () => {
		const calls: string[] = [];
		const projects = [createProject("project-1")];
		const pluginManifestResponse: PluginManifestResponse = { plugins: [], diagnostics: [] };
		const models = [createModel()];

		await expect(
			loadShellBootstrapRequest({
				get: async (path) => {
					calls.push(path);
					if (path === "/api/projects") return { projects };
					if (path === "/api/plugins/manifest") return pluginManifestResponse;
					if (path === "/api/models") return { models };
					throw new Error(`Unexpected path ${path}`);
				},
			}),
		).resolves.toEqual({ projects, pluginManifestResponse, models });

		expect(calls.sort()).toEqual(["/api/models", "/api/plugins/manifest", "/api/projects"]);
	});

	it("loads project workspaces from the scoped project endpoint", async () => {
		const calls: string[] = [];
		const workspaces = [createWorkspace("workspace-1")];

		await expect(
			loadProjectWorkspacesRequest({
				projectId: "project/one",
				get: async (path) => {
					calls.push(path);
					return { workspaces };
				},
			}),
		).resolves.toEqual(workspaces);

		expect(calls).toEqual(["/api/projects/project%2Fone/workspaces"]);
	});

	it("loads workspace sessions from the scoped workspace endpoint", async () => {
		const calls: string[] = [];
		const sessions = [createSession("session-1")];

		await expect(
			loadWorkspaceSessionsRequest({
				workspaceId: "workspace/one",
				get: async (path) => {
					calls.push(path);
					return { sessions };
				},
			}),
		).resolves.toEqual(sessions);

		expect(calls).toEqual(["/api/workspaces/workspace%2Fone/sessions"]);
	});
});

function createProject(id: string): Project {
	return {
		id,
		name: id,
		path: `/projects/${id}`,
		createdAt: "2026-05-31T00:00:00.000Z",
		updatedAt: "2026-05-31T00:00:00.000Z",
	};
}

function createWorkspace(id: string): Workspace {
	return {
		id,
		projectId: "project-1",
		name: id,
		path: `/workspaces/${id}`,
		isGit: false,
		isWorktree: false,
	};
}

function createSession(id: string): SessionSummary {
	return {
		id,
		workspaceId: "workspace-1",
		title: id,
		path: `/sessions/${id}.jsonl`,
		status: "idle",
		updatedAt: "2026-05-31T00:00:00.000Z",
		archived: false,
	};
}

function createModel(): ModelSummary {
	return {
		provider: "openai",
		id: "gpt-5.2-codex",
		name: "GPT-5.2 Codex",
		contextWindow: 200_000,
		maxTokens: 8_192,
		reasoning: true,
		supportsImages: true,
		configured: true,
	};
}
