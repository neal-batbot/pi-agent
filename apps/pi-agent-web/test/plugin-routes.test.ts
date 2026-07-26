import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExtensionUiRequestRegistry } from "../src/server/extension-ui-requests.js";
import { listModelSummaries } from "../src/server/model-catalog.js";
import { handlePluginRoutes } from "../src/server/routes/plugins.js";
import type { SessionLookup } from "../src/server/routes/sessions.js";
import { SessionMetadataStore } from "../src/server/session-metadata-store.js";
import { WorkbenchEventStore } from "../src/server/workbench-event-store.js";
import type { SessionDaemon } from "../src/sessiond/session-daemon.js";
import type { ModelSelection, SessionSummary, Workspace } from "../src/shared/types.js";
import { createApiContext, createJsonResponse } from "./e2e/fixtures.js";

afterEach(() => {
	vi.unstubAllEnvs();
});

function createWorkspace(path: string): Workspace {
	return {
		id: "workspace-1",
		projectId: "project-1",
		name: "Workspace",
		path,
		isGit: false,
		isWorktree: false,
	};
}

function createSession(workspace: Workspace): SessionSummary {
	return {
		id: "session-1",
		workspaceId: workspace.id,
		title: "Session",
		path: join(workspace.path, "session.jsonl"),
		status: "idle",
		updatedAt: new Date(0).toISOString(),
		archived: false,
	};
}

describe("plugin routes", () => {
	it("returns plugin manifest diagnostics for invalid local plugins", async () => {
		const dataDir = await mkdtemp(join(tmpdir(), "pi-agent-web-plugin-diagnostics-routes-"));
		vi.stubEnv("PI_AGENT_WEB_DATA_DIR", dataDir);
		await mkdir(join(dataDir, "plugins", "invalid"), { recursive: true });
		await writeFile(
			join(dataDir, "plugins", "invalid", "manifest.json"),
			JSON.stringify({
				id: "invalid",
				name: "Invalid",
				apiVersion: 2,
			}),
		);
		const response = createJsonResponse();

		const handled = await handlePluginRoutes(createApiContext("GET", "/api/plugins/manifest", response.response), {
			daemon: {} as SessionDaemon,
			extensionUiRequests: {} as ExtensionUiRequestRegistry,
			sessionLookup: {
				findSession: async () => undefined,
				findSessionInWorkspace: async () => undefined,
			},
			sessionMetadataStore: new SessionMetadataStore(join(dataDir, "session-metadata.json")),
			workbenchEventStore: new WorkbenchEventStore(join(dataDir, "workbench-events.jsonl")),
		});

		expect(handled).toBe(true);
		expect(response.status()).toBe(200);
		expect(response.readBody()).toEqual({
			plugins: [],
			diagnostics: [
				expect.objectContaining({
					directory: "invalid",
					severity: "error",
					message: "Plugin manifest apiVersion must be 1",
				}),
			],
		});
	});

	it("audits declarative trusted plugin panel views without executing browser plugin code", async () => {
		const dataDir = await mkdtemp(join(tmpdir(), "pi-agent-web-plugin-panel-routes-"));
		vi.stubEnv("PI_AGENT_WEB_DATA_DIR", dataDir);
		await mkdir(join(dataDir, "plugins", "assistant"), { recursive: true });
		await writeFile(
			join(dataDir, "plugins", "assistant", "manifest.json"),
			JSON.stringify({
				id: "assistant",
				name: "Assistant",
				apiVersion: 1,
				panels: [
					{
						id: "workspace-info",
						title: "Workspace Info",
						placement: "workspace",
						trustLevel: "trusted",
						permissions: ["readWorkspace"],
						rendering: "manifest",
						description: "Shows workspace metadata.",
						links: [{ label: "Docs", url: "https://example.com/docs" }],
					},
				],
			}),
		);
		const workbenchEventStore = new WorkbenchEventStore(join(dataDir, "workbench-events.jsonl"));
		const response = createJsonResponse();

		const handled = await handlePluginRoutes(
			createApiContext("POST", "/api/plugins/assistant/panels/workspace-info", response.response, {
				workspaceId: "workspace-1",
			}),
			{
				daemon: {} as SessionDaemon,
				extensionUiRequests: {} as ExtensionUiRequestRegistry,
				sessionLookup: {
					findSession: async () => undefined,
					findSessionInWorkspace: async () => undefined,
				},
				sessionMetadataStore: new SessionMetadataStore(join(dataDir, "session-metadata.json")),
				workbenchEventStore,
			},
		);

		expect(handled).toBe(true);
		expect(response.status()).toBe(200);
		expect(response.readBody()).toMatchObject({
			panel: {
				id: "workspace-info",
				rendering: "manifest",
				description: "Shows workspace metadata.",
			},
		});
		await expect(workbenchEventStore.list({ workspaceId: "workspace-1" })).resolves.toEqual([
			expect.objectContaining({
				type: "plugin",
				title: "assistant/workspace-info",
				detail: "plugin:assistant:panel:workspace-info",
				workspaceId: "workspace-1",
			}),
		]);
	});

	it("executes trusted prompt actions through the session daemon", async () => {
		const dataDir = await mkdtemp(join(tmpdir(), "pi-agent-web-plugin-routes-"));
		vi.stubEnv("PI_AGENT_WEB_DATA_DIR", dataDir);
		await mkdir(join(dataDir, "plugins", "assistant"), { recursive: true });
		await writeFile(
			join(dataDir, "plugins", "assistant", "manifest.json"),
			JSON.stringify({
				id: "assistant",
				name: "Assistant",
				apiVersion: 1,
				actions: [
					{
						id: "summarize",
						title: "Summarize",
						placement: "session",
						trustLevel: "trusted",
						permissions: ["readSession", "runSessionPrompt"],
						prompt: "Summarize the current session.",
					},
				],
			}),
		);
		const workspace = createWorkspace(dataDir);
		const session = createSession(workspace);
		const prompts: string[] = [];
		const daemon = {
			enqueuePrompt: async (_session: SessionSummary, _workspace: Workspace, prompt: string) => {
				prompts.push(prompt);
			},
		} as unknown as SessionDaemon;
		const sessionLookup: SessionLookup = {
			findSession: async (sessionId) => (sessionId === session.id ? { session, workspace } : undefined),
			findSessionInWorkspace: async () => undefined,
		};
		const response = createJsonResponse();
		const sessionMetadataStore = new SessionMetadataStore(join(dataDir, "session-metadata.json"));
		const workbenchEventStore = new WorkbenchEventStore(join(dataDir, "workbench-events.jsonl"));

		const handled = await handlePluginRoutes(
			createApiContext("POST", "/api/plugins/assistant/actions/summarize", response.response, {
				sessionId: session.id,
				trustAccepted: true,
			}),
			{
				daemon,
				extensionUiRequests: {} as ExtensionUiRequestRegistry,
				sessionLookup,
				sessionMetadataStore,
				workbenchEventStore,
			},
		);

		expect(handled).toBe(true);
		expect(response.status()).toBe(202);
		expect(response.readBody()).toMatchObject({
			ok: true,
			pluginId: "assistant",
			actionId: "summarize",
			sessionId: session.id,
		});
		expect(prompts).toEqual(["Summarize the current session."]);
		await expect(sessionMetadataStore.getStatus(session.id)).resolves.toBe("streaming");
		await expect(workbenchEventStore.list({ workspaceId: workspace.id, sessionIds: [session.id] })).resolves.toEqual([
			expect.objectContaining({
				type: "plugin",
				title: "assistant/summarize",
				detail: "plugin:assistant:action:summarize",
				sessionId: session.id,
				workspaceId: workspace.id,
			}),
		]);
	});

	it("restores persisted model selection before executing trusted prompt actions", async () => {
		const dataDir = await mkdtemp(join(tmpdir(), "pi-agent-web-plugin-routes-model-"));
		vi.stubEnv("PI_AGENT_WEB_DATA_DIR", dataDir);
		await mkdir(join(dataDir, "plugins", "assistant"), { recursive: true });
		await writeFile(
			join(dataDir, "plugins", "assistant", "manifest.json"),
			JSON.stringify({
				id: "assistant",
				name: "Assistant",
				apiVersion: 1,
				actions: [
					{
						id: "summarize",
						title: "Summarize",
						placement: "session",
						trustLevel: "trusted",
						permissions: ["readSession", "runSessionPrompt"],
						prompt: "Summarize the current session.",
					},
				],
			}),
		);
		const model = listModelSummaries()[0];
		if (!model) throw new Error("Expected at least one model in catalog");
		const workspace = createWorkspace(dataDir);
		const session = createSession(workspace);
		const calls: string[] = [];
		const daemon = {
			setModel: async (_sessionId: string, selection: ModelSelection) => {
				calls.push(`model:${selection.provider}/${selection.id}`);
			},
			enqueuePrompt: async (_session: SessionSummary, _workspace: Workspace, prompt: string) => {
				calls.push(`prompt:${prompt}`);
			},
		} as unknown as SessionDaemon;
		const sessionLookup: SessionLookup = {
			findSession: async (sessionId) => (sessionId === session.id ? { session, workspace } : undefined),
			findSessionInWorkspace: async () => undefined,
		};
		const response = createJsonResponse();
		const sessionMetadataStore = new SessionMetadataStore(join(dataDir, "session-metadata.json"));
		await sessionMetadataStore.setModel(session.id, { provider: model.provider, id: model.id });

		await expect(
			handlePluginRoutes(
				createApiContext("POST", "/api/plugins/assistant/actions/summarize", response.response, {
					sessionId: session.id,
					trustAccepted: true,
				}),
				{
					daemon,
					extensionUiRequests: {} as ExtensionUiRequestRegistry,
					sessionLookup,
					sessionMetadataStore,
					workbenchEventStore: new WorkbenchEventStore(join(dataDir, "workbench-events.jsonl")),
				},
			),
		).resolves.toBe(true);

		expect(response.status()).toBe(202);
		expect(calls).toEqual([`model:${model.provider}/${model.id}`, "prompt:Summarize the current session."]);
	});

	it("requires explicit trust confirmation before executing trusted plugin actions", async () => {
		const dataDir = await mkdtemp(join(tmpdir(), "pi-agent-web-plugin-routes-trust-"));
		vi.stubEnv("PI_AGENT_WEB_DATA_DIR", dataDir);
		await mkdir(join(dataDir, "plugins", "assistant"), { recursive: true });
		await writeFile(
			join(dataDir, "plugins", "assistant", "manifest.json"),
			JSON.stringify({
				id: "assistant",
				name: "Assistant",
				apiVersion: 1,
				actions: [
					{
						id: "summarize",
						title: "Summarize",
						placement: "session",
						trustLevel: "trusted",
						permissions: ["readSession", "runSessionPrompt"],
						prompt: "Summarize the current session.",
					},
				],
			}),
		);
		const workspace = createWorkspace(dataDir);
		const session = createSession(workspace);
		const daemon = {
			enqueuePrompt: async () => {
				throw new Error("should not execute");
			},
		} as unknown as SessionDaemon;
		const sessionLookup: SessionLookup = {
			findSession: async (sessionId) => (sessionId === session.id ? { session, workspace } : undefined),
			findSessionInWorkspace: async () => undefined,
		};
		const response = createJsonResponse();

		const handled = await handlePluginRoutes(
			createApiContext("POST", "/api/plugins/assistant/actions/summarize", response.response, {
				sessionId: session.id,
			}),
			{
				daemon,
				extensionUiRequests: {} as ExtensionUiRequestRegistry,
				sessionLookup,
				sessionMetadataStore: new SessionMetadataStore(join(dataDir, "session-metadata.json")),
				workbenchEventStore: new WorkbenchEventStore(join(dataDir, "workbench-events.jsonl")),
			},
		);

		expect(handled).toBe(true);
		expect(response.status()).toBe(409);
		expect(response.readBody()).toMatchObject({
			error: "Plugin action execution requires explicit trustAccepted confirmation",
			pluginId: "assistant",
			actionId: "summarize",
		});
	});

	it("marks the session errored when a trusted prompt action cannot be queued", async () => {
		const dataDir = await mkdtemp(join(tmpdir(), "pi-agent-web-plugin-routes-failure-"));
		vi.stubEnv("PI_AGENT_WEB_DATA_DIR", dataDir);
		await mkdir(join(dataDir, "plugins", "assistant"), { recursive: true });
		await writeFile(
			join(dataDir, "plugins", "assistant", "manifest.json"),
			JSON.stringify({
				id: "assistant",
				name: "Assistant",
				apiVersion: 1,
				actions: [
					{
						id: "summarize",
						title: "Summarize",
						placement: "session",
						trustLevel: "trusted",
						permissions: ["readSession", "runSessionPrompt"],
						prompt: "Summarize the current session.",
					},
				],
			}),
		);
		const workspace = createWorkspace(dataDir);
		const session = createSession(workspace);
		const daemon = {
			enqueuePrompt: async () => {
				throw new Error("daemon unavailable");
			},
		} as unknown as SessionDaemon;
		const sessionLookup: SessionLookup = {
			findSession: async (sessionId) => (sessionId === session.id ? { session, workspace } : undefined),
			findSessionInWorkspace: async () => undefined,
		};
		const response = createJsonResponse();
		const sessionMetadataStore = new SessionMetadataStore(join(dataDir, "session-metadata.json"));
		const workbenchEventStore = new WorkbenchEventStore(join(dataDir, "workbench-events.jsonl"));

		const handled = await handlePluginRoutes(
			createApiContext("POST", "/api/plugins/assistant/actions/summarize", response.response, {
				sessionId: session.id,
				trustAccepted: true,
			}),
			{
				daemon,
				extensionUiRequests: {} as ExtensionUiRequestRegistry,
				sessionLookup,
				sessionMetadataStore,
				workbenchEventStore,
			},
		);

		expect(handled).toBe(true);
		expect(response.status()).toBe(500);
		expect(response.readBody()).toMatchObject({
			error: "daemon unavailable",
			pluginId: "assistant",
			actionId: "summarize",
			sessionId: session.id,
		});
		await expect(sessionMetadataStore.getStatus(session.id)).resolves.toBe("error");
		await expect(workbenchEventStore.list({ workspaceId: workspace.id, sessionIds: [session.id] })).resolves.toEqual([
			expect.objectContaining({
				type: "error",
				title: "assistant/summarize",
				detail: "plugin:assistant:action:summarize:error:daemon unavailable",
			}),
			expect.objectContaining({
				type: "plugin",
				title: "assistant/summarize",
				detail: "plugin:assistant:action:summarize",
			}),
		]);
	});
});
