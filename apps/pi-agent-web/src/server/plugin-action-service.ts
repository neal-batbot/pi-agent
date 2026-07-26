import type { SessionDaemon } from "../sessiond/session-daemon.js";
import type { PluginAction } from "../shared/types.js";
import type { SessionLookup } from "./routes/sessions.js";
import type { SessionMetadataStore } from "./session-metadata-store.js";
import { restorePersistedModel } from "./session-prompt-actions.js";
import type { WorkbenchEventStore } from "./workbench-event-store.js";
import { createPluginActionErrorWorkbenchEvent, createPluginActionWorkbenchEvent } from "./workbench-events.js";

export type PluginActionExecutionResult =
	| { sessionId: string; status: "completed" }
	| { error: string; status: "not-found" }
	| { error: string; pluginId: string; actionId: string; status: "failed"; sessionId: string };

export async function executeTrustedPromptPluginAction(options: {
	action: PluginAction;
	actionId: string;
	daemon: SessionDaemon;
	pluginId: string;
	sessionId: string;
	sessionLookup: SessionLookup;
	sessionMetadataStore: SessionMetadataStore;
	workbenchEventStore: WorkbenchEventStore;
}): Promise<PluginActionExecutionResult> {
	const found = await options.sessionLookup.findSession(options.sessionId);
	if (!found) return { status: "not-found", error: "Session not found" };
	try {
		await restorePersistedModel(options.sessionId, options.daemon, options.sessionMetadataStore);
		await options.sessionMetadataStore.setStatus(options.sessionId, "streaming");
		await options.workbenchEventStore.append(
			createPluginActionWorkbenchEvent({
				pluginId: options.pluginId,
				actionId: options.actionId,
				sessionId: options.sessionId,
				workspaceId: found.workspace.id,
			}),
		);
		await options.daemon.enqueuePrompt(found.session, found.workspace, options.action.prompt || "");
		return { status: "completed", sessionId: options.sessionId };
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		await options.sessionMetadataStore.setStatus(options.sessionId, "error");
		await options.workbenchEventStore.append(
			createPluginActionErrorWorkbenchEvent({
				pluginId: options.pluginId,
				actionId: options.actionId,
				sessionId: options.sessionId,
				workspaceId: found.workspace.id,
				message,
			}),
		);
		return {
			status: "failed",
			error: message,
			pluginId: options.pluginId,
			actionId: options.actionId,
			sessionId: options.sessionId,
		};
	}
}
