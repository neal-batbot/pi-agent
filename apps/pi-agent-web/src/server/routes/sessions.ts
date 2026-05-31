import type { SessionDaemon } from "../../sessiond/session-daemon.js";
import type { SessionSummary, Workspace } from "../../shared/types.js";
import type { ArchiveStore } from "../archive-store.js";
import { type ApiRequestContext, decodePathSegment, notFound, readJson, sendJson } from "../http.js";
import { listModelSummaries } from "../model-catalog.js";
import { readSessionHistory } from "../session-history.js";
import { runSessionLifecycleAction } from "../session-lifecycle-actions.js";
import type { SessionMetadataStore } from "../session-metadata-store.js";
import { setSessionModel } from "../session-model-actions.js";
import { enqueueSessionPrompt, resumeInterruptedSessionPrompt } from "../session-prompt-actions.js";
import { listSessionSummaries } from "../session-summaries.js";
import type { WorkbenchEventStore } from "../workbench-event-store.js";
import {
	createWorkspaceSession,
	listWorkspaceSessions,
	statusWithMetadataFallback,
} from "../workspace-session-actions.js";
import type { ProjectLookup } from "./projects.js";

interface SessionRouteDependencies {
	archiveStore: ArchiveStore;
	daemon: SessionDaemon;
	lookup: ProjectLookup;
	sessionMetadataStore: SessionMetadataStore;
	workbenchEventStore: WorkbenchEventStore;
}

interface SessionLookupDependencies {
	archiveStore: ArchiveStore;
	daemon: SessionDaemon;
	lookup: ProjectLookup;
	sessionMetadataStore: SessionMetadataStore;
}

export interface SessionLookup {
	findSession(sessionId: string): Promise<{ session: SessionSummary; workspace: Workspace } | undefined>;
	findSessionInWorkspace(
		workspace: Workspace,
		sessionId: string,
	): Promise<{ session: SessionSummary; workspace: Workspace } | undefined>;
}

export function createSessionLookup({
	archiveStore,
	daemon,
	lookup,
	sessionMetadataStore,
}: SessionLookupDependencies): SessionLookup {
	return {
		async findSession(sessionId: string) {
			const archived = await archiveStore.list();
			for (const workspace of await lookup.listAllWorkspaces()) {
				const sessions = await listSessionSummaries(workspace, undefined, archived, {
					statusForSession: (id) => statusWithMetadataFallback(id, daemon, sessionMetadataStore),
				});
				const session = sessions.find((candidate) => candidate.id === sessionId);
				if (session) {
					return { session, workspace };
				}
			}
			return undefined;
		},
		async findSessionInWorkspace(workspace: Workspace, sessionId: string) {
			const archived = await archiveStore.list();
			const sessions = await listSessionSummaries(workspace, undefined, archived, {
				statusForSession: (id) => statusWithMetadataFallback(id, daemon, sessionMetadataStore),
			});
			const session = sessions.find((candidate) => candidate.id === sessionId);
			return session ? { session, workspace } : undefined;
		},
	};
}

export async function handleSessionRoutes(
	context: ApiRequestContext,
	dependencies: SessionRouteDependencies,
	sessionLookup: SessionLookup,
): Promise<boolean> {
	const { response, segments } = context;

	if (segments[0] === "api" && segments[1] === "workspaces" && segments[3] === "sessions") {
		const workspaceId = decodePathSegment(segments[2]);
		const workspace = workspaceId ? await dependencies.lookup.findWorkspace(workspaceId) : undefined;
		if (!workspace) {
			notFound(response);
			return true;
		}
		await handleWorkspaceSessionRoutes(context, dependencies, sessionLookup, workspace);
		return true;
	}
	if (segments[0] === "api" && segments[1] === "sessions" && segments[3] !== "extension-ui-request") {
		const sessionId = decodePathSegment(segments[2]);
		const found = sessionId ? await sessionLookup.findSession(sessionId) : undefined;
		if (!sessionId || !found) {
			notFound(response);
			return true;
		}
		await handleSessionActionRoutes(context, dependencies, found.session, found.workspace, sessionId, 3);
		return true;
	}
	return false;
}

async function handleWorkspaceSessionRoutes(
	context: ApiRequestContext,
	dependencies: SessionRouteDependencies,
	sessionLookup: SessionLookup,
	workspace: Workspace,
): Promise<void> {
	const { response, segments, method, request } = context;

	if (segments[4]) {
		const sessionId = decodePathSegment(segments[4]);
		const found = sessionId ? await sessionLookup.findSessionInWorkspace(workspace, sessionId) : undefined;
		if (!sessionId || !found) {
			notFound(response);
			return;
		}
		await handleSessionActionRoutes(context, dependencies, found.session, found.workspace, sessionId, 5);
		return;
	}
	if (method === "GET") {
		sendJson(response, 200, {
			sessions: await listWorkspaceSessions({
				workspace,
				archiveStore: dependencies.archiveStore,
				daemon: dependencies.daemon,
				sessionMetadataStore: dependencies.sessionMetadataStore,
			}),
		});
		return;
	}
	if (method === "POST") {
		const body = await readJson(request);
		sendJson(response, 201, {
			session: await createWorkspaceSession({
				workspace,
				archiveStore: dependencies.archiveStore,
				title: String(body.title || ""),
			}),
		});
		return;
	}
	notFound(response);
}

async function handleSessionActionRoutes(
	{ request, response, segments, method }: ApiRequestContext,
	{ archiveStore, daemon, sessionMetadataStore, workbenchEventStore }: SessionRouteDependencies,
	session: SessionSummary,
	workspace: Workspace,
	sessionId: string,
	actionIndex: number,
): Promise<void> {
	const action = segments[actionIndex];
	if (method === "GET" && action === "history") {
		sendJson(
			response,
			200,
			readSessionHistory(
				session,
				workspace,
				await statusWithMetadataFallback(sessionId, daemon, sessionMetadataStore),
				await sessionMetadataStore.getModel(sessionId),
				await sessionMetadataStore.getInterruptedPrompt(sessionId),
			),
		);
		return;
	}
	if (method === "POST" && action === "prompt") {
		const body = await readJson(request);
		const prompt = String(body.prompt || "").trim();
		if (!prompt) {
			sendJson(response, 400, { error: "Prompt is required" });
			return;
		}
		const result = await enqueueSessionPrompt({
			daemon,
			sessionMetadataStore,
			session,
			workspace,
			sessionId,
			prompt,
		});
		if (result.status === "failed") {
			sendJson(response, 500, { error: result.error, sessionId: result.sessionId });
			return;
		}
		sendJson(response, 200, { ok: true });
		return;
	}
	if (method === "POST" && action === "resume-interrupted") {
		const result = await resumeInterruptedSessionPrompt({
			daemon,
			sessionMetadataStore,
			session,
			workspace,
			sessionId,
		});
		if (result.status === "rejected") {
			sendJson(response, 409, { error: result.error, sessionId: result.sessionId });
			return;
		}
		if (result.status === "failed") {
			sendJson(response, 500, { error: result.error, sessionId: result.sessionId });
			return;
		}
		sendJson(response, 202, { ok: true, resumed: true });
		return;
	}
	if (method === "POST" && action === "model") {
		const body = await readJson(request);
		const result = await setSessionModel({
			body,
			daemon,
			sessionId,
			sessionMetadataStore,
			models: listModelSummaries(),
		});
		if (result.status === "invalid") {
			sendJson(response, 400, { error: result.error });
			return;
		}
		if (result.status === "failed") {
			sendJson(response, 500, { error: result.error, sessionId: result.sessionId });
			return;
		}
		sendJson(response, 200, { ok: true });
		return;
	}
	if (method === "POST" && action === "abort") {
		const result = await runSessionLifecycleAction({
			action: "abort",
			archiveStore,
			daemon,
			session,
			sessionId,
			sessionMetadataStore,
			workspace,
			workbenchEventStore,
		});
		if (result.status === "failed") {
			sendJson(response, 500, { error: result.error, sessionId: result.sessionId, action: result.action });
			return;
		}
		sendJson(response, 200, { ok: true });
		return;
	}
	if (method === "POST" && action === "stop") {
		const result = await runSessionLifecycleAction({
			action: "stop",
			archiveStore,
			daemon,
			session,
			sessionId,
			sessionMetadataStore,
			workspace,
			workbenchEventStore,
		});
		if (result.status === "failed") {
			sendJson(response, 500, { error: result.error, sessionId: result.sessionId, action: result.action });
			return;
		}
		sendJson(response, 200, { ok: true });
		return;
	}
	if (method === "POST" && action === "archive") {
		await runSessionLifecycleAction({
			action: "archive",
			archiveStore,
			daemon,
			session,
			sessionId,
			sessionMetadataStore,
			workspace,
			workbenchEventStore,
		});
		sendJson(response, 200, { ok: true });
		return;
	}
	if (method === "POST" && action === "restore") {
		await runSessionLifecycleAction({
			action: "restore",
			archiveStore,
			daemon,
			session,
			sessionId,
			sessionMetadataStore,
			workspace,
			workbenchEventStore,
		});
		sendJson(response, 200, { ok: true });
		return;
	}
	notFound(response);
}
