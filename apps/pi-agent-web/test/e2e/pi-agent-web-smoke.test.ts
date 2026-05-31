import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ArchiveStore } from "../../src/server/archive-store.js";
import { ProjectStore } from "../../src/server/project-store.js";
import { createProjectLookup, handleProjectRoutes } from "../../src/server/routes/projects.js";
import { createSessionLookup, handleSessionRoutes } from "../../src/server/routes/sessions.js";
import { SessionMetadataStore } from "../../src/server/session-metadata-store.js";
import { WorkbenchEventStore } from "../../src/server/workbench-event-store.js";
import { createDaemonWorkbenchEvent } from "../../src/server/workbench-events.js";
import { SessionDaemon } from "../../src/sessiond/session-daemon.js";
import type { AgentRuntime, AgentRuntimeFactory } from "../../src/sessiond/types.js";
import type { DaemonEvent, Project, SessionSummary, Workspace } from "../../src/shared/types.js";
import { asRecord, createApiContext, createJsonResponse, waitFor } from "./fixtures.js";

describe("Pi Agent Web smoke flow", () => {
	it("creates a project, discovers a workspace, creates a session, and queues prompts immediately", async () => {
		const workspaceDir = await mkdtemp(join(tmpdir(), "pi-agent-web-e2e-workspace-"));
		const dataDir = await mkdtemp(join(tmpdir(), "pi-agent-web-e2e-data-"));
		const projectStore = new ProjectStore(join(dataDir, "projects.json"));
		const archiveStore = new ArchiveStore(join(dataDir, "archive.json"));
		const sessionMetadataStore = new SessionMetadataStore(join(dataDir, "session-metadata.json"));
		const workbenchEventStore = new WorkbenchEventStore(join(dataDir, "events.jsonl"));
		const prompts: string[] = [];
		const runtimeEvents: DaemonEvent[] = [];
		let releaseRuntime: (() => void) | undefined;
		const runtimeFactory: AgentRuntimeFactory = async ({ session, emit }) =>
			new Promise<AgentRuntime>((resolve) => {
				releaseRuntime = () =>
					resolve({
						prompt: async (text) => {
							prompts.push(text);
							emit({
								type: "agent_event",
								sessionId: session.id,
								status: "streaming",
								event: { type: "tool_call", toolName: "artifacts", name: "artifacts" },
							});
						},
						setModel: async () => {},
						abort: async () => {},
						stop: async () => {},
						reload: async () => {},
					});
			});
		const daemon = new SessionDaemon(runtimeFactory);
		daemon.subscribeAll((event) => {
			runtimeEvents.push(event);
			void workbenchEventStore.append(createDaemonWorkbenchEvent(event));
		});
		const lookup = createProjectLookup(projectStore);
		const sessionLookup = createSessionLookup({ archiveStore, daemon, lookup, sessionMetadataStore });

		const project = await createProject(projectStore, lookup, workspaceDir);
		const workspace = await listFirstWorkspace(projectStore, lookup, project);
		const session = await createSession(
			archiveStore,
			daemon,
			lookup,
			sessionLookup,
			workspace,
			sessionMetadataStore,
			workbenchEventStore,
		);
		await assertArchiveRestoreLifecycle(
			archiveStore,
			daemon,
			lookup,
			sessionLookup,
			workspace,
			session,
			sessionMetadataStore,
			workbenchEventStore,
		);

		const promptResponse = createJsonResponse();
		const promptHandled = await handleSessionRoutes(
			createApiContext(
				"POST",
				`/api/workspaces/${encodeURIComponent(workspace.id)}/sessions/${session.id}/prompt`,
				promptResponse.response,
				{ prompt: "Reply with OK only." },
			),
			{ archiveStore, daemon, lookup, sessionMetadataStore, workbenchEventStore },
			sessionLookup,
		);

		expect(promptHandled).toBe(true);
		expect(promptResponse.status()).toBe(200);
		expect(promptResponse.readBody()).toEqual({ ok: true });
		expect(runtimeEvents).toContainEqual(
			expect.objectContaining({ type: "prompt_queued", prompt: "Reply with OK only.", status: "streaming" }),
		);
		expect(daemon.getStatus(session.id)).toBe("streaming");
		expect(prompts).toEqual([]);

		releaseRuntime?.();
		await waitFor(() => prompts.includes("Reply with OK only."), "faux runtime prompt");
		await waitFor(() => runtimeEvents.some((event) => event.type === "runtime_started"), "runtime_started event");
		await waitFor(() => runtimeEvents.some((event) => event.type === "agent_event"), "artifact tool event");

		const events = await workbenchEventStore.list({ workspaceId: workspace.id, sessionIds: [session.id] });
		expect(events).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ type: "message", detail: "Reply with OK only." }),
				expect.objectContaining({ title: "tool_call", detail: "artifacts" }),
			]),
		);
	});
});

async function createProject(projectStore: ProjectStore, lookup: ReturnType<typeof createProjectLookup>, path: string) {
	const response = createJsonResponse();
	const handled = await handleProjectRoutes(
		createApiContext("POST", "/api/projects", response.response, { name: "Fixture Project", path }),
		projectStore,
		lookup,
	);
	expect(handled).toBe(true);
	expect(response.status()).toBe(201);
	const body = asRecord(response.readBody());
	return asRecord(body.project) as unknown as Project;
}

async function listFirstWorkspace(
	projectStore: ProjectStore,
	lookup: ReturnType<typeof createProjectLookup>,
	project: Project,
): Promise<Workspace> {
	const response = createJsonResponse();
	const handled = await handleProjectRoutes(
		createApiContext("GET", `/api/projects/${project.id}/workspaces`, response.response),
		projectStore,
		lookup,
	);
	expect(handled).toBe(true);
	expect(response.status()).toBe(200);
	const body = asRecord(response.readBody());
	const workspaces = body.workspaces;
	if (!Array.isArray(workspaces) || workspaces.length === 0) throw new Error("Expected workspace");
	return workspaces[0] as Workspace;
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
			title: "Smoke session",
		}),
		{ archiveStore, daemon, lookup, sessionMetadataStore, workbenchEventStore },
		sessionLookup,
	);
	expect(handled).toBe(true);
	expect(response.status()).toBe(201);
	const body = asRecord(response.readBody());
	return asRecord(body.session) as unknown as SessionSummary;
}

async function assertArchiveRestoreLifecycle(
	archiveStore: ArchiveStore,
	daemon: SessionDaemon,
	lookup: ReturnType<typeof createProjectLookup>,
	sessionLookup: ReturnType<typeof createSessionLookup>,
	workspace: Workspace,
	session: SessionSummary,
	sessionMetadataStore: SessionMetadataStore,
	workbenchEventStore: WorkbenchEventStore,
): Promise<void> {
	const archiveResponse = createJsonResponse();
	await expect(
		handleSessionRoutes(
			createApiContext(
				"POST",
				`/api/workspaces/${encodeURIComponent(workspace.id)}/sessions/${session.id}/archive`,
				archiveResponse.response,
			),
			{ archiveStore, daemon, lookup, sessionMetadataStore, workbenchEventStore },
			sessionLookup,
		),
	).resolves.toBe(true);
	expect(archiveResponse.status()).toBe(200);
	expect(archiveResponse.readBody()).toEqual({ ok: true });
	await expect(
		listWorkspaceSessions(
			archiveStore,
			daemon,
			lookup,
			sessionLookup,
			workspace,
			sessionMetadataStore,
			workbenchEventStore,
		),
	).resolves.toContainEqual(expect.objectContaining({ id: session.id, archived: true }));

	const restoreResponse = createJsonResponse();
	await expect(
		handleSessionRoutes(
			createApiContext(
				"POST",
				`/api/workspaces/${encodeURIComponent(workspace.id)}/sessions/${session.id}/restore`,
				restoreResponse.response,
			),
			{ archiveStore, daemon, lookup, sessionMetadataStore, workbenchEventStore },
			sessionLookup,
		),
	).resolves.toBe(true);
	expect(restoreResponse.status()).toBe(200);
	expect(restoreResponse.readBody()).toEqual({ ok: true });
	await expect(
		listWorkspaceSessions(
			archiveStore,
			daemon,
			lookup,
			sessionLookup,
			workspace,
			sessionMetadataStore,
			workbenchEventStore,
		),
	).resolves.toContainEqual(expect.objectContaining({ id: session.id, archived: false }));
}

async function listWorkspaceSessions(
	archiveStore: ArchiveStore,
	daemon: SessionDaemon,
	lookup: ReturnType<typeof createProjectLookup>,
	sessionLookup: ReturnType<typeof createSessionLookup>,
	workspace: Workspace,
	sessionMetadataStore: SessionMetadataStore,
	workbenchEventStore: WorkbenchEventStore,
): Promise<SessionSummary[]> {
	const response = createJsonResponse();
	const handled = await handleSessionRoutes(
		createApiContext("GET", `/api/workspaces/${encodeURIComponent(workspace.id)}/sessions`, response.response),
		{ archiveStore, daemon, lookup, sessionMetadataStore, workbenchEventStore },
		sessionLookup,
	);
	expect(handled).toBe(true);
	expect(response.status()).toBe(200);
	const body = asRecord(response.readBody());
	if (!Array.isArray(body.sessions)) throw new Error("Expected sessions response");
	return body.sessions as SessionSummary[];
}
