import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { CURRENT_SESSION_VERSION, SessionManager } from "@earendil-works/pi-coding-agent";
import type { SessionSummary, Workspace } from "../shared/types.js";
import { listSessionSummaries } from "./session-summaries.js";

function createHeader(sessionId: string, cwd: string, timestamp: string): string {
	return JSON.stringify({
		type: "session",
		version: CURRENT_SESSION_VERSION,
		id: sessionId,
		timestamp,
		cwd,
	});
}

function createSessionInfo(name: string, timestamp: string): string {
	return JSON.stringify({
		type: "session_info",
		id: "session-title",
		parentId: null,
		timestamp,
		name,
	});
}

export async function createSessionSummary(
	workspace: Workspace,
	options: {
		title?: string;
		sessionDir?: string;
		archivedSessionIds: Set<string>;
	},
): Promise<SessionSummary> {
	const manager = SessionManager.create(workspace.path, options.sessionDir);
	const filePath = manager.getSessionFile();
	if (!filePath) {
		throw new Error("Failed to create persisted session");
	}

	const timestamp = new Date().toISOString();
	const title = options.title?.trim() || "Untitled session";
	await mkdir(dirname(filePath), { recursive: true });
	await writeFile(
		filePath,
		`${createHeader(manager.getSessionId(), workspace.path, timestamp)}\n${createSessionInfo(title, timestamp)}\n`,
	);

	const summaries = await listSessionSummaries(workspace, options.sessionDir, options.archivedSessionIds);
	const summary = summaries.find((item) => item.id === manager.getSessionId());
	if (!summary) {
		throw new Error(`Created session was not listed: ${manager.getSessionId()}`);
	}
	return summary;
}
