import type { SessionDaemon } from "../sessiond/session-daemon.js";
import type { SessionSummary, Workspace } from "../shared/types.js";
import type { ArchiveStore } from "./archive-store.js";
import type { SessionMetadataStore } from "./session-metadata-store.js";
import type { WorkbenchEventStore } from "./workbench-event-store.js";
import { createSessionActionWorkbenchEvent } from "./workbench-events.js";

export type SessionLifecycleAction = "abort" | "stop" | "archive" | "restore";

export type SessionLifecycleActionResult =
	| { status: "completed" }
	| { action: "abort" | "stop"; error: string; sessionId: string; status: "failed" };

export async function runSessionLifecycleAction(options: {
	action: SessionLifecycleAction;
	archiveStore: ArchiveStore;
	daemon: SessionDaemon;
	session: SessionSummary;
	sessionId: string;
	sessionMetadataStore: SessionMetadataStore;
	workspace: Workspace;
	workbenchEventStore: WorkbenchEventStore;
}): Promise<SessionLifecycleActionResult> {
	if (options.action === "abort") return abortSession(options);
	if (options.action === "stop") return stopSession(options);
	if (options.action === "archive") {
		await options.archiveStore.archive(options.sessionId);
		await appendCompletedSessionAction(options);
		return { status: "completed" };
	}
	await options.archiveStore.restore(options.sessionId);
	await appendCompletedSessionAction(options);
	return { status: "completed" };
}

async function abortSession(options: {
	daemon: SessionDaemon;
	sessionId: string;
	sessionMetadataStore: SessionMetadataStore;
	workspace: Workspace;
	workbenchEventStore: WorkbenchEventStore;
}): Promise<SessionLifecycleActionResult> {
	const runResult = await runSessionDaemonAction(options, "abort", () => options.daemon.abort(options.sessionId));
	if (runResult.status === "failed") return runResult;
	await options.sessionMetadataStore.setStatus(options.sessionId, "idle");
	await options.sessionMetadataStore.clearActivePrompt(options.sessionId);
	await appendCompletedSessionAction({ ...options, action: "abort" });
	return { status: "completed" };
}

async function stopSession(options: {
	daemon: SessionDaemon;
	sessionId: string;
	sessionMetadataStore: SessionMetadataStore;
	workspace: Workspace;
	workbenchEventStore: WorkbenchEventStore;
}): Promise<SessionLifecycleActionResult> {
	const runResult = await runSessionDaemonAction(options, "stop", () => options.daemon.stop(options.sessionId));
	if (runResult.status === "failed") return runResult;
	await options.sessionMetadataStore.setStatus(options.sessionId, "stopped");
	await options.sessionMetadataStore.clearActivePrompt(options.sessionId);
	await appendCompletedSessionAction({ ...options, action: "stop" });
	return { status: "completed" };
}

async function runSessionDaemonAction(
	options: {
		sessionId: string;
		workspace: Workspace;
		workbenchEventStore: WorkbenchEventStore;
	},
	action: "abort" | "stop",
	run: () => Promise<void>,
): Promise<SessionLifecycleActionResult> {
	try {
		await run();
		return { status: "completed" };
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		await options.workbenchEventStore.append(
			createSessionActionWorkbenchEvent({
				action,
				outcome: "failed",
				sessionId: options.sessionId,
				message,
				workspaceId: options.workspace.id,
			}),
		);
		return { status: "failed", error: message, sessionId: options.sessionId, action };
	}
}

async function appendCompletedSessionAction(options: {
	action: SessionLifecycleAction;
	sessionId: string;
	workspace: Workspace;
	workbenchEventStore: WorkbenchEventStore;
}): Promise<void> {
	await options.workbenchEventStore.append(
		createSessionActionWorkbenchEvent({
			action: options.action,
			outcome: "completed",
			sessionId: options.sessionId,
			workspaceId: options.workspace.id,
		}),
	);
}
