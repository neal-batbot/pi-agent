import type { SessionDaemon } from "../sessiond/session-daemon.js";
import type { SessionSummary, Workspace } from "../shared/types.js";
import type { ArchiveStore } from "./archive-store.js";
import type { SessionMetadataStore } from "./session-metadata-store.js";
import { createSessionSummary } from "./session-service.js";
import { listSessionSummaries } from "./session-summaries.js";

export async function listWorkspaceSessions(options: {
	archiveStore: ArchiveStore;
	daemon: SessionDaemon;
	sessionMetadataStore: SessionMetadataStore;
	workspace: Workspace;
}): Promise<SessionSummary[]> {
	const archived = await options.archiveStore.list();
	return listSessionSummaries(options.workspace, undefined, archived, {
		statusForSession: (id) => statusWithMetadataFallback(id, options.daemon, options.sessionMetadataStore),
		modelForSession: (id) => options.sessionMetadataStore.getModel(id),
		updatedAtForSession: (id) => options.sessionMetadataStore.getUpdatedAt(id),
	});
}

export async function createWorkspaceSession(options: {
	archiveStore: ArchiveStore;
	title: string;
	workspace: Workspace;
}): Promise<SessionSummary> {
	const archived = await options.archiveStore.list();
	return createSessionSummary(options.workspace, {
		title: options.title,
		archivedSessionIds: archived,
	});
}

export async function statusWithMetadataFallback(
	sessionId: string,
	daemon: SessionDaemon,
	sessionMetadataStore: SessionMetadataStore,
): Promise<SessionSummary["status"]> {
	const daemonStatus = daemon.getStatus(sessionId);
	if (daemonStatus !== "idle") return daemonStatus;
	return (await sessionMetadataStore.getStatus(sessionId)) ?? daemonStatus;
}
