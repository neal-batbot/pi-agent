import { SessionManager } from "@earendil-works/pi-coding-agent";
import type { ModelSelection, SessionStatus, SessionSummary, Workspace } from "../shared/types.js";

export interface SessionSummaryOptions {
	statusForSession?: (sessionId: string) => SessionStatus | Promise<SessionStatus>;
	modelForSession?: (sessionId: string) => Promise<ModelSelection | undefined>;
	updatedAtForSession?: (sessionId: string) => Promise<string | undefined>;
}

export async function listSessionSummaries(
	workspace: Workspace,
	sessionDir: string | undefined,
	archivedSessionIds: Set<string>,
	options: SessionSummaryOptions = {},
): Promise<SessionSummary[]> {
	const sessions = await SessionManager.list(workspace.path, sessionDir);
	return Promise.all(
		sessions.map(async (session) => {
			const model = await options.modelForSession?.(session.id);
			const status = await options.statusForSession?.(session.id);
			const updatedAt = await options.updatedAtForSession?.(session.id);
			return {
				id: session.id,
				workspaceId: workspace.id,
				title: session.name || session.firstMessage || "Untitled session",
				path: session.path,
				status: status ?? "idle",
				model: model ? formatModelSelection(model) : undefined,
				updatedAt: latestIso(session.modified.toISOString(), updatedAt),
				archived: archivedSessionIds.has(session.id),
			};
		}),
	);
}

function formatModelSelection(model: ModelSelection): string {
	return `${model.provider}/${model.id}`;
}

function latestIso(base: string, candidate: string | undefined): string {
	if (!candidate) return base;
	return candidate > base ? candidate : base;
}
