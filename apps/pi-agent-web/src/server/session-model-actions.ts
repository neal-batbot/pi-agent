import type { SessionDaemon } from "../sessiond/session-daemon.js";
import type { ModelSelection, ModelSummary } from "../shared/types.js";
import { readModelSelection } from "./model-catalog.js";
import type { SessionMetadataStore } from "./session-metadata-store.js";

export type SessionModelActionResult =
	| { status: "completed" }
	| { error: string; status: "invalid" }
	| { error: string; sessionId: string; status: "failed" };

export async function setSessionModel(options: {
	body: unknown;
	daemon: SessionDaemon;
	models: ModelSummary[];
	sessionId: string;
	sessionMetadataStore: SessionMetadataStore;
}): Promise<SessionModelActionResult> {
	const selection = readModelSelection(options.body, options.models);
	if (!selection) return { status: "invalid", error: "Invalid model selection" };
	const daemonResult = await setDaemonModel(options.daemon, options.sessionId, selection);
	if (daemonResult.status === "failed") return daemonResult;
	await options.sessionMetadataStore.setModel(options.sessionId, selection);
	return { status: "completed" };
}

async function setDaemonModel(
	daemon: SessionDaemon,
	sessionId: string,
	selection: ModelSelection,
): Promise<{ status: "completed" } | { error: string; sessionId: string; status: "failed" }> {
	try {
		await daemon.setModel(sessionId, selection);
		return { status: "completed" };
	} catch (error) {
		return { status: "failed", error: error instanceof Error ? error.message : String(error), sessionId };
	}
}
