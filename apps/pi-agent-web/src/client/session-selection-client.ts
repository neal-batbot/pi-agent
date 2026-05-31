import type { ModelSummary, SessionHistoryResponse } from "../shared/types.js";
import { api } from "./api.js";
import { selectedHistoryModelKey } from "./model-selection.js";
import { createScopedSessionPaths, RemotePiAgentSession } from "./remote-session.js";

type SessionHistoryGet = (path: string) => Promise<SessionHistoryResponse>;
type RemoteSessionFactory = (options: {
	history: SessionHistoryResponse;
	models: ModelSummary[];
	origin: string;
	sessionId: string;
	workspaceId: string;
}) => RemotePiAgentSession;

export type SelectedRemoteSessionResult =
	| { status: "skipped" }
	| {
			interruptedPrompt: string;
			remoteSession: RemotePiAgentSession;
			selectedModelKey: string;
			status: "completed";
	  };

export async function loadSelectedRemoteSession(options: {
	createRemoteSession?: RemoteSessionFactory;
	get?: SessionHistoryGet;
	models: ModelSummary[];
	origin: string;
	selectedModelKey: string;
	sessionId: string;
	workspaceId: string;
}): Promise<SelectedRemoteSessionResult> {
	if (!options.sessionId) return { status: "skipped" };
	const get = options.get || ((path: string) => api<SessionHistoryResponse>(path));
	const createRemoteSession =
		options.createRemoteSession ||
		((factoryOptions) =>
			new RemotePiAgentSession(
				factoryOptions.workspaceId,
				factoryOptions.sessionId,
				factoryOptions.origin,
				factoryOptions.history,
				factoryOptions.models,
			));
	const history = await get(createScopedSessionPaths(options.workspaceId, options.sessionId).history);
	return {
		status: "completed",
		interruptedPrompt: history.interruptedPrompt || "",
		remoteSession: createRemoteSession({
			history,
			models: options.models,
			origin: options.origin,
			sessionId: options.sessionId,
			workspaceId: options.workspaceId,
		}),
		selectedModelKey: selectedHistoryModelKey(history.model, options.selectedModelKey),
	};
}
