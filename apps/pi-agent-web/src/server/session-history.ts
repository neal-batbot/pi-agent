import { SessionManager } from "@earendil-works/pi-coding-agent";
import type {
	ModelSelection,
	SessionHistoryResponse,
	SessionStatus,
	SessionSummary,
	Workspace,
} from "../shared/types.js";

export function readSessionHistory(
	session: SessionSummary,
	workspace: Workspace,
	status: SessionStatus,
	modelOverride?: ModelSelection,
	interruptedPrompt?: string,
): SessionHistoryResponse {
	const manager = SessionManager.open(session.path, undefined, workspace.path);
	const context = manager.buildSessionContext();
	const model = context.model ? { provider: context.model.provider, id: context.model.modelId } : modelOverride;
	return {
		sessionId: session.id,
		messages: context.messages,
		model,
		thinkingLevel: context.thinkingLevel,
		status,
		interruptedPrompt,
	};
}
