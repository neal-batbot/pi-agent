import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ArchiveStore } from "../src/server/archive-store.js";
import { ProjectStore } from "../src/server/project-store.js";
import { createProjectLookup } from "../src/server/routes/projects.js";
import { createSessionLookup, handleSessionRoutes } from "../src/server/routes/sessions.js";
import { handleWorkbenchRoutes } from "../src/server/routes/workbench.js";
import { SessionMetadataStore } from "../src/server/session-metadata-store.js";
import { WorkbenchEventStore } from "../src/server/workbench-event-store.js";
import { SessionDaemon } from "../src/sessiond/session-daemon.js";
import type { AgentRuntimeFactory } from "../src/sessiond/types.js";
import type { SessionSummary, Workspace } from "../src/shared/types.js";
import { asRecord, createApiContext, createJsonResponse } from "./e2e/fixtures.js";

describe("workbench routes", () => {
	it("returns persisted artifact activity for a workspace session", async () => {
		const fixture = await createWorkbenchRouteFixture();
		const session = await createSession(
			fixture.archiveStore,
			fixture.daemon,
			fixture.lookup,
			fixture.sessionLookup,
			fixture.workspace,
			fixture.sessionMetadataStore,
			fixture.workbenchEventStore,
		);
		await fixture.workbenchEventStore.append({
			id: "artifact-event",
			type: "artifact",
			title: "tool_execution_end",
			detail: "create demo.html",
			createdAt: "2026-05-26T00:00:00.000Z",
			sessionId: session.id,
		});

		const response = createJsonResponse();
		const handled = await handleWorkbenchRoutes(
			createApiContext(
				"GET",
				`/api/workspaces/${encodeURIComponent(fixture.workspace.id)}/activity`,
				response.response,
			),
			{ lookup: fixture.lookup, workbenchEventStore: fixture.workbenchEventStore },
		);

		expect(handled).toBe(true);
		expect(response.status()).toBe(200);
		expect(asRecord(response.readBody()).events).toEqual([
			expect.objectContaining({ id: "artifact-event", type: "artifact", detail: "create demo.html" }),
		]);
	});

	it("persists validated client-originated error activity", async () => {
		const fixture = await createWorkbenchRouteFixture();
		const session = await createSession(
			fixture.archiveStore,
			fixture.daemon,
			fixture.lookup,
			fixture.sessionLookup,
			fixture.workspace,
			fixture.sessionMetadataStore,
			fixture.workbenchEventStore,
		);
		const response = createJsonResponse();

		const handled = await handleWorkbenchRoutes(
			createApiContext(
				"POST",
				`/api/workspaces/${encodeURIComponent(fixture.workspace.id)}/activity`,
				response.response,
				{
					id: "client-error-Package action failed-package unavailable",
					type: "error",
					title: "Package action failed",
					detail: "package unavailable",
					sessionId: session.id,
				},
			),
			{ lookup: fixture.lookup, workbenchEventStore: fixture.workbenchEventStore },
		);

		expect(handled).toBe(true);
		expect(response.status()).toBe(201);
		await expect(fixture.workbenchEventStore.list({ sessionIds: [session.id] })).resolves.toEqual([
			expect.objectContaining({
				id: "client-error-Package action failed-package unavailable",
				type: "error",
				title: "Package action failed",
				detail: "package unavailable",
				workspaceId: fixture.workspace.id,
				sessionId: session.id,
			}),
		]);
	});

	it("rejects client activity for sessions outside the workspace", async () => {
		const fixture = await createWorkbenchRouteFixture();
		const response = createJsonResponse();

		const handled = await handleWorkbenchRoutes(
			createApiContext(
				"POST",
				`/api/workspaces/${encodeURIComponent(fixture.workspace.id)}/activity`,
				response.response,
				{
					type: "error",
					title: "Package action failed",
					detail: "package unavailable",
					sessionId: "other-session",
				},
			),
			{ lookup: fixture.lookup, workbenchEventStore: fixture.workbenchEventStore },
		);

		expect(handled).toBe(true);
		expect(response.status()).toBe(400);
		expect(response.readBody()).toEqual({ error: "Invalid workbench activity event" });
		await expect(fixture.workbenchEventStore.list()).resolves.toEqual([]);
	});
});

const runtimeFactory: AgentRuntimeFactory = async () => ({
	prompt: async () => {},
	setModel: async () => {},
	abort: async () => {},
	stop: async () => {},
	reload: async () => {},
});

async function firstWorkspace(lookup: ReturnType<typeof createProjectLookup>): Promise<Workspace> {
	const workspaces = await lookup.listAllWorkspaces();
	const workspace = workspaces[0];
	if (!workspace) throw new Error("Expected workspace");
	return workspace;
}

async function createWorkbenchRouteFixture(): Promise<{
	archiveStore: ArchiveStore;
	daemon: SessionDaemon;
	lookup: ReturnType<typeof createProjectLookup>;
	sessionLookup: ReturnType<typeof createSessionLookup>;
	sessionMetadataStore: SessionMetadataStore;
	workbenchEventStore: WorkbenchEventStore;
	workspace: Workspace;
}> {
	const workspaceDir = await mkdtemp(join(tmpdir(), "pi-agent-web-workbench-workspace-"));
	const dataDir = await mkdtemp(join(tmpdir(), "pi-agent-web-workbench-data-"));
	const projectStore = new ProjectStore(join(dataDir, "projects.json"));
	const archiveStore = new ArchiveStore(join(dataDir, "archive.json"));
	const sessionMetadataStore = new SessionMetadataStore(join(dataDir, "session-metadata.json"));
	const workbenchEventStore = new WorkbenchEventStore(join(dataDir, "workbench-events.jsonl"));
	const daemon = new SessionDaemon(runtimeFactory);
	const lookup = createProjectLookup(projectStore);
	const sessionLookup = createSessionLookup({ archiveStore, daemon, lookup, sessionMetadataStore });
	const project = await projectStore.create({ name: "Fixture", path: workspaceDir });
	const workspace =
		(await lookup.findWorkspace(`project-${project.id}:workspace-${workspaceDir}`)) || (await firstWorkspace(lookup));
	return { archiveStore, daemon, lookup, sessionLookup, sessionMetadataStore, workbenchEventStore, workspace };
}

async function createSession(
	archiveStore: ArchiveStore,
	daemon: SessionDaemon,
	lookup: ReturnType<typeof createProjectLookup>,
	sessionLookup: ReturnType<typeof createSessionLookup>,
	workspace: Workspace,
	sessionMetadataStore: SessionMetadataStore,
	workbenchEventStore: WorkbenchEventStore,
): Promise<SessionSummary> {
	const response = createJsonResponse();
	const handled = await handleSessionRoutes(
		createApiContext("POST", `/api/workspaces/${encodeURIComponent(workspace.id)}/sessions`, response.response, {
			title: "Workbench session",
		}),
		{ archiveStore, daemon, lookup, sessionMetadataStore, workbenchEventStore },
		sessionLookup,
	);
	expect(handled).toBe(true);
	expect(response.status()).toBe(201);
	return asRecord(response.readBody()).session as unknown as SessionSummary;
}
