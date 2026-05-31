import type { SessionSummary } from "../shared/types.js";
import { api } from "./api.js";
import { createScopedSessionPaths } from "./remote-session.js";
import { errorMessage } from "./workbench-audit.js";

type SessionLifecyclePost = (path: string, init?: RequestInit) => Promise<unknown>;

export type CreateSessionResult =
	| { session: SessionSummary; status: "completed" }
	| { status: "skipped" }
	| { message: string; status: "failed" };

export type ResumeInterruptedRunResult =
	| { status: "completed" }
	| { status: "skipped" }
	| { auditTitle: string; message: string; status: "failed" };

interface CreateSessionResponse {
	session: SessionSummary;
}

export async function createSessionRequest(options: {
	post?: SessionLifecyclePost;
	title?: string;
	workspaceId: string;
}): Promise<CreateSessionResult> {
	if (!options.workspaceId) return { status: "skipped" };
	const post = options.post || ((path: string, init?: RequestInit) => api<unknown>(path, init));
	try {
		const response = await post(`/api/workspaces/${encodeURIComponent(options.workspaceId)}/sessions`, {
			method: "POST",
			body: JSON.stringify({ title: options.title || "New session" }),
		});
		if (!isCreateSessionResponse(response)) {
			return { status: "failed", message: "Session create response was invalid." };
		}
		return { status: "completed", session: response.session };
	} catch (error) {
		return { status: "failed", message: errorMessage(error) };
	}
}

export function resumeInterruptedRunTrustText(prompt: string): string {
	return `Resume interrupted run?\n\n${prompt}`;
}

export async function resumeInterruptedRunRequest(options: {
	post?: SessionLifecyclePost;
	sessionId: string;
	workspaceId: string;
}): Promise<ResumeInterruptedRunResult> {
	if (!options.workspaceId || !options.sessionId) return { status: "skipped" };
	const post = options.post || ((path: string, init?: RequestInit) => api<unknown>(path, init));
	const paths = createScopedSessionPaths(options.workspaceId, options.sessionId);
	try {
		await post(paths.resumeInterrupted, { method: "POST" });
		return { status: "completed" };
	} catch (error) {
		return {
			status: "failed",
			auditTitle: "Resume interrupted run failed",
			message: errorMessage(error),
		};
	}
}

export function applyInterruptedRunResumed(sessions: readonly SessionSummary[], sessionId: string): SessionSummary[] {
	return sessions.map((session) => (session.id === sessionId ? { ...session, status: "streaming" } : session));
}

function isCreateSessionResponse(value: unknown): value is CreateSessionResponse {
	if (typeof value !== "object" || value === null || !("session" in value)) return false;
	const session = value.session;
	return typeof session === "object" && session !== null && "id" in session && typeof session.id === "string";
}
