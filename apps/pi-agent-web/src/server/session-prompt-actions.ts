import type { SessionDaemon } from "../sessiond/session-daemon.js";
import type { SessionSummary, Workspace } from "../shared/types.js";
import type { SessionMetadataStore } from "./session-metadata-store.js";

export type SessionPromptActionResult =
	| { status: "completed" }
	| { error: string; sessionId: string; status: "failed" }
	| { error: string; sessionId: string; status: "rejected" };

export async function enqueueSessionPrompt(options: {
	daemon: SessionDaemon;
	prompt: string;
	session: SessionSummary;
	sessionId: string;
	sessionMetadataStore: SessionMetadataStore;
	workspace: Workspace;
}): Promise<SessionPromptActionResult> {
	try {
		await restorePersistedModel(options.sessionId, options.daemon, options.sessionMetadataStore);
		await options.sessionMetadataStore.setStreamingPrompt(options.sessionId, options.prompt);
		await options.daemon.enqueuePrompt(options.session, options.workspace, options.prompt);
		return { status: "completed" };
	} catch (error) {
		return markPromptActionFailed(options.sessionId, options.sessionMetadataStore, error);
	}
}

export async function resumeInterruptedSessionPrompt(options: {
	daemon: SessionDaemon;
	session: SessionSummary;
	sessionId: string;
	sessionMetadataStore: SessionMetadataStore;
	workspace: Workspace;
}): Promise<SessionPromptActionResult> {
	const prompt = await options.sessionMetadataStore.getInterruptedPrompt(options.sessionId);
	if (!prompt) {
		return {
			status: "rejected",
			error: "No interrupted prompt is available to resume",
			sessionId: options.sessionId,
		};
	}
	try {
		await restorePersistedModel(options.sessionId, options.daemon, options.sessionMetadataStore);
		await options.sessionMetadataStore.setStreamingPrompt(options.sessionId, prompt);
		await options.sessionMetadataStore.clearInterruptedPrompt(options.sessionId);
		await options.daemon.enqueuePrompt(options.session, options.workspace, prompt);
		return { status: "completed" };
	} catch (error) {
		return markPromptActionFailed(options.sessionId, options.sessionMetadataStore, error);
	}
}

export async function restorePersistedModel(
	sessionId: string,
	daemon: SessionDaemon,
	sessionMetadataStore: SessionMetadataStore,
): Promise<void> {
	const model = await sessionMetadataStore.getModel(sessionId);
	if (model) {
		await daemon.setModel(sessionId, model);
	}
}

async function markPromptActionFailed(
	sessionId: string,
	sessionMetadataStore: SessionMetadataStore,
	error: unknown,
): Promise<SessionPromptActionResult> {
	const message = error instanceof Error ? error.message : String(error);
	await sessionMetadataStore.setStatus(sessionId, "error");
	await sessionMetadataStore.clearActivePrompt(sessionId);
	return { status: "failed", error: message, sessionId };
}
