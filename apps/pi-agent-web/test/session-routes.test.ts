import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ArchiveStore } from "../src/server/archive-store.js";
import { listModelSummaries } from "../src/server/model-catalog.js";
import { handleSessionRoutes, type SessionLookup } from "../src/server/routes/sessions.js";
import { SessionMetadataStore } from "../src/server/session-metadata-store.js";
import { WorkbenchEventStore } from "../src/server/workbench-event-store.js";
import type { SessionDaemon } from "../src/sessiond/session-daemon.js";
import type { ModelSelection, SessionSummary, Workspace } from "../src/shared/types.js";
import { createApiContext, createJsonResponse } from "./e2e/fixtures.js";

describe("session routes", () => {
	it("rejects invalid model selections before mutating daemon or metadata state", async () => {
		const fixture = await createSessionRouteFixture();
		const daemon = {
			getStatus: () => "idle",
			setModel: async (_sessionId: string, _selection: ModelSelection) => {
				throw new Error("setModel should not be called for invalid selection");
			},
		} as unknown as SessionDaemon;
		const response = createJsonResponse();

		await expect(
			handleSessionRoutes(
				createApiContext("POST", `/api/sessions/${fixture.session.id}/model`, response.response, {
					provider: "",
					id: "missing",
				}),
				{
					archiveStore: fixture.archiveStore,
					daemon,
					lookup: fixture.lookup,
					sessionMetadataStore: fixture.sessionMetadataStore,
					workbenchEventStore: fixture.workbenchEventStore,
				},
				fixture.sessionLookup,
			),
		).resolves.toBe(true);

		expect(response.status()).toBe(400);
		expect(response.readBody()).toEqual({ error: "Invalid model selection" });
		await expect(fixture.sessionMetadataStore.getModel(fixture.session.id)).resolves.toBeUndefined();
	});

	it("does not persist model selections that fail in the daemon", async () => {
		const fixture = await createSessionRouteFixture();
		const model = listModelSummaries()[0];
		if (!model) throw new Error("Expected at least one model in catalog");
		const daemon = {
			getStatus: () => "idle",
			setModel: async () => {
				throw new Error("daemon unavailable");
			},
		} as unknown as SessionDaemon;
		const response = createJsonResponse();

		await expect(
			handleSessionRoutes(
				createApiContext("POST", `/api/sessions/${fixture.session.id}/model`, response.response, {
					provider: model.provider,
					id: model.id,
				}),
				{
					archiveStore: fixture.archiveStore,
					daemon,
					lookup: fixture.lookup,
					sessionMetadataStore: fixture.sessionMetadataStore,
					workbenchEventStore: fixture.workbenchEventStore,
				},
				fixture.sessionLookup,
			),
		).resolves.toBe(true);

		expect(response.status()).toBe(500);
		expect(response.readBody()).toEqual({ error: "daemon unavailable", sessionId: fixture.session.id });
		await expect(fixture.sessionMetadataStore.getModel(fixture.session.id)).resolves.toBeUndefined();
	});

	it("rejects blank prompts before mutating daemon or metadata state", async () => {
		const fixture = await createSessionRouteFixture();
		const prompts: string[] = [];
		const daemon = {
			getStatus: () => "idle",
			enqueuePrompt: async (_session: SessionSummary, _workspace: Workspace, prompt: string) => {
				prompts.push(prompt);
			},
		} as unknown as SessionDaemon;
		const response = createJsonResponse();

		await expect(
			handleSessionRoutes(
				createApiContext("POST", `/api/sessions/${fixture.session.id}/prompt`, response.response, {
					prompt: "   ",
				}),
				{
					archiveStore: fixture.archiveStore,
					daemon,
					lookup: fixture.lookup,
					sessionMetadataStore: fixture.sessionMetadataStore,
					workbenchEventStore: fixture.workbenchEventStore,
				},
				fixture.sessionLookup,
			),
		).resolves.toBe(true);

		expect(response.status()).toBe(400);
		expect(response.readBody()).toEqual({ error: "Prompt is required" });
		expect(prompts).toEqual([]);
		await expect(fixture.sessionMetadataStore.getStatus(fixture.session.id)).resolves.toBeUndefined();
	});

	it("marks the session errored when prompt enqueue fails", async () => {
		const fixture = await createSessionRouteFixture();
		const daemon = {
			getStatus: () => "idle",
			setModel: async () => {},
			enqueuePrompt: async () => {
				throw new Error("daemon unavailable");
			},
		} as unknown as SessionDaemon;
		const response = createJsonResponse();

		await expect(
			handleSessionRoutes(
				createApiContext("POST", `/api/sessions/${fixture.session.id}/prompt`, response.response, {
					prompt: "run checks",
				}),
				{
					archiveStore: fixture.archiveStore,
					daemon,
					lookup: fixture.lookup,
					sessionMetadataStore: fixture.sessionMetadataStore,
					workbenchEventStore: fixture.workbenchEventStore,
				},
				fixture.sessionLookup,
			),
		).resolves.toBe(true);

		expect(response.status()).toBe(500);
		expect(response.readBody()).toEqual({ error: "daemon unavailable", sessionId: fixture.session.id });
		await expect(fixture.sessionMetadataStore.getStatus(fixture.session.id)).resolves.toBe("error");
	});

	it("restores persisted model selection before enqueueing a prompt after restart", async () => {
		const fixture = await createSessionRouteFixture();
		const model = listModelSummaries()[0];
		if (!model) throw new Error("Expected at least one model in catalog");
		await fixture.sessionMetadataStore.setModel(fixture.session.id, { provider: model.provider, id: model.id });
		const calls: string[] = [];
		const daemon = {
			getStatus: () => "idle",
			setModel: async (_sessionId: string, selection: ModelSelection) => {
				calls.push(`model:${selection.provider}/${selection.id}`);
			},
			enqueuePrompt: async (_session: SessionSummary, _workspace: Workspace, prompt: string) => {
				calls.push(`prompt:${prompt}`);
			},
		} as unknown as SessionDaemon;
		const response = createJsonResponse();

		await expect(
			handleSessionRoutes(
				createApiContext("POST", `/api/sessions/${fixture.session.id}/prompt`, response.response, {
					prompt: "continue with the selected model",
				}),
				{
					archiveStore: fixture.archiveStore,
					daemon,
					lookup: fixture.lookup,
					sessionMetadataStore: fixture.sessionMetadataStore,
					workbenchEventStore: fixture.workbenchEventStore,
				},
				fixture.sessionLookup,
			),
		).resolves.toBe(true);

		expect(response.status()).toBe(200);
		expect(calls).toEqual([`model:${model.provider}/${model.id}`, "prompt:continue with the selected model"]);
		await expect(fixture.sessionMetadataStore.getStatus(fixture.session.id)).resolves.toBe("streaming");
	});

	it("resumes an interrupted prompt after server restart", async () => {
		const fixture = await createSessionRouteFixture();
		await fixture.sessionMetadataStore.setStreamingPrompt(fixture.session.id, "finish the interrupted work");
		await fixture.sessionMetadataStore.markInterruptedStreamingSessions("server restarted");
		const calls: string[] = [];
		const daemon = {
			getStatus: () => "idle",
			setModel: async () => {},
			enqueuePrompt: async (_session: SessionSummary, _workspace: Workspace, prompt: string) => {
				calls.push(prompt);
			},
		} as unknown as SessionDaemon;
		const response = createJsonResponse();

		await expect(
			handleSessionRoutes(
				createApiContext("POST", `/api/sessions/${fixture.session.id}/resume-interrupted`, response.response),
				{
					archiveStore: fixture.archiveStore,
					daemon,
					lookup: fixture.lookup,
					sessionMetadataStore: fixture.sessionMetadataStore,
					workbenchEventStore: fixture.workbenchEventStore,
				},
				fixture.sessionLookup,
			),
		).resolves.toBe(true);

		expect(response.status()).toBe(202);
		expect(response.readBody()).toEqual({ ok: true, resumed: true });
		expect(calls).toEqual(["finish the interrupted work"]);
		await expect(fixture.sessionMetadataStore.getStatus(fixture.session.id)).resolves.toBe("streaming");
		await expect(fixture.sessionMetadataStore.getInterruptedPrompt(fixture.session.id)).resolves.toBeUndefined();
	});

	it("exposes interrupted prompt metadata with session history", async () => {
		const fixture = await createSessionRouteFixture();
		await fixture.sessionMetadataStore.setStreamingPrompt(fixture.session.id, "recover this prompt");
		await fixture.sessionMetadataStore.markInterruptedStreamingSessions("server restarted");
		const response = createJsonResponse();

		await expect(
			handleSessionRoutes(
				createApiContext("GET", `/api/sessions/${fixture.session.id}/history`, response.response),
				{
					archiveStore: fixture.archiveStore,
					daemon: { getStatus: () => "idle" } as unknown as SessionDaemon,
					lookup: fixture.lookup,
					sessionMetadataStore: fixture.sessionMetadataStore,
					workbenchEventStore: fixture.workbenchEventStore,
				},
				fixture.sessionLookup,
			),
		).resolves.toBe(true);

		expect(response.status()).toBe(200);
		expect(response.readBody()).toMatchObject({
			sessionId: fixture.session.id,
			status: "error",
			interruptedPrompt: "recover this prompt",
		});
	});

	it("rejects interrupted prompt resume when no resumable prompt exists", async () => {
		const fixture = await createSessionRouteFixture();
		const response = createJsonResponse();

		await expect(
			handleSessionRoutes(
				createApiContext("POST", `/api/sessions/${fixture.session.id}/resume-interrupted`, response.response),
				{
					archiveStore: fixture.archiveStore,
					daemon: { getStatus: () => "idle" } as unknown as SessionDaemon,
					lookup: fixture.lookup,
					sessionMetadataStore: fixture.sessionMetadataStore,
					workbenchEventStore: fixture.workbenchEventStore,
				},
				fixture.sessionLookup,
			),
		).resolves.toBe(true);

		expect(response.status()).toBe(409);
		expect(response.readBody()).toEqual({
			error: "No interrupted prompt is available to resume",
			sessionId: fixture.session.id,
		});
	});

	it("hydrates session history with recovered metadata status after restart", async () => {
		const fixture = await createSessionRouteFixture();
		await fixture.sessionMetadataStore.setStatus(fixture.session.id, "streaming");
		await fixture.sessionMetadataStore.markInterruptedStreamingSessions("server restarted");
		const daemon = {
			getStatus: () => "idle",
		} as unknown as SessionDaemon;
		const response = createJsonResponse();

		await expect(
			handleSessionRoutes(
				createApiContext("GET", `/api/sessions/${fixture.session.id}/history`, response.response),
				{
					archiveStore: fixture.archiveStore,
					daemon,
					lookup: fixture.lookup,
					sessionMetadataStore: fixture.sessionMetadataStore,
					workbenchEventStore: fixture.workbenchEventStore,
				},
				fixture.sessionLookup,
			),
		).resolves.toBe(true);

		expect(response.status()).toBe(200);
		expect(response.readBody()).toMatchObject({
			sessionId: fixture.session.id,
			status: "error",
		});
	});

	it("returns structured errors when abort and stop fail", async () => {
		for (const action of ["abort", "stop"] as const) {
			const fixture = await createSessionRouteFixture();
			await fixture.sessionMetadataStore.setStatus(fixture.session.id, "streaming");
			const daemon = {
				getStatus: () => "streaming",
				abort: async () => {
					throw new Error("daemon unavailable");
				},
				stop: async () => {
					throw new Error("daemon unavailable");
				},
			} as unknown as SessionDaemon;
			const response = createJsonResponse();

			await expect(
				handleSessionRoutes(
					createApiContext("POST", `/api/sessions/${fixture.session.id}/${action}`, response.response),
					{
						archiveStore: fixture.archiveStore,
						daemon,
						lookup: fixture.lookup,
						sessionMetadataStore: fixture.sessionMetadataStore,
						workbenchEventStore: fixture.workbenchEventStore,
					},
					fixture.sessionLookup,
				),
			).resolves.toBe(true);

			expect(response.status()).toBe(500);
			expect(response.readBody()).toEqual({
				error: "daemon unavailable",
				sessionId: fixture.session.id,
				action,
			});
			await expect(fixture.sessionMetadataStore.getStatus(fixture.session.id)).resolves.toBe("streaming");
			await expect(fixture.workbenchEventStore.list({ sessionIds: [fixture.session.id] })).resolves.toEqual([
				expect.objectContaining({
					type: "error",
					title: `Session ${action} failed`,
					detail: "daemon unavailable",
					sessionId: fixture.session.id,
					workspaceId: fixture.workspace.id,
				}),
			]);
		}
	});

	it("persists successful session lifecycle actions as workbench activity", async () => {
		for (const action of ["abort", "stop", "archive", "restore"] as const) {
			const fixture = await createSessionRouteFixture();
			const daemon = {
				getStatus: () => "streaming",
				abort: async () => {},
				stop: async () => {},
			} as unknown as SessionDaemon;
			const response = createJsonResponse();

			await expect(
				handleSessionRoutes(
					createApiContext("POST", `/api/sessions/${fixture.session.id}/${action}`, response.response),
					{
						archiveStore: fixture.archiveStore,
						daemon,
						lookup: fixture.lookup,
						sessionMetadataStore: fixture.sessionMetadataStore,
						workbenchEventStore: fixture.workbenchEventStore,
					},
					fixture.sessionLookup,
				),
			).resolves.toBe(true);

			expect(response.status()).toBe(200);
			await expect(fixture.workbenchEventStore.list({ sessionIds: [fixture.session.id] })).resolves.toEqual([
				expect.objectContaining({
					type: "message",
					title: `Session ${action}`,
					detail: `session:${fixture.session.id}:action:${action}:completed`,
					sessionId: fixture.session.id,
					workspaceId: fixture.workspace.id,
				}),
			]);
		}
	});
});

async function createSessionRouteFixture(): Promise<{
	archiveStore: ArchiveStore;
	lookup: {
		listAllWorkspaces(): Promise<Workspace[]>;
		findProject(): Promise<undefined>;
		findWorkspace(): Promise<Workspace>;
	};
	session: SessionSummary;
	sessionLookup: SessionLookup;
	sessionMetadataStore: SessionMetadataStore;
	workbenchEventStore: WorkbenchEventStore;
	workspace: Workspace;
}> {
	const dataDir = await mkdtemp(join(tmpdir(), "pi-agent-web-session-routes-"));
	const workspace: Workspace = {
		id: "workspace-1",
		projectId: "project-1",
		name: "Workspace",
		path: dataDir,
		isGit: false,
		isWorktree: false,
	};
	const session: SessionSummary = {
		id: "session-1",
		workspaceId: workspace.id,
		title: "Session",
		path: join(dataDir, "session.jsonl"),
		status: "idle",
		updatedAt: new Date(0).toISOString(),
		archived: false,
	};
	const lookup = {
		listAllWorkspaces: async () => [workspace],
		findProject: async () => undefined,
		findWorkspace: async () => workspace,
	};
	const sessionLookup: SessionLookup = {
		findSession: async (sessionId) => (sessionId === session.id ? { session, workspace } : undefined),
		findSessionInWorkspace: async () => undefined,
	};
	return {
		archiveStore: new ArchiveStore(join(dataDir, "archive.json")),
		lookup,
		session,
		sessionLookup,
		sessionMetadataStore: new SessionMetadataStore(join(dataDir, "session-metadata.json")),
		workbenchEventStore: new WorkbenchEventStore(join(dataDir, "workbench-events.jsonl")),
		workspace,
	};
}
