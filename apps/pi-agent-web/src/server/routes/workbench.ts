import type { WorkbenchEvent } from "../../shared/types.js";
import { getWorkspaceGitDiff } from "../git-diff.js";
import { getWorkspaceGitStatus } from "../git-status.js";
import { type ApiRequestContext, decodePathSegment, notFound, readJson, sendJson } from "../http.js";
import { listSessionSummaries } from "../session-summaries.js";
import type { WorkbenchEventStore } from "../workbench-event-store.js";
import { listWorkspaceFiles } from "../workspace-files.js";
import type { ProjectLookup } from "./projects.js";

interface WorkbenchRouteDependencies {
	lookup: ProjectLookup;
	workbenchEventStore: WorkbenchEventStore;
}

export async function handleWorkbenchRoutes(
	context: ApiRequestContext,
	{ lookup, workbenchEventStore }: WorkbenchRouteDependencies,
): Promise<boolean> {
	const { response, segments, method } = context;
	if (
		segments[0] !== "api" ||
		segments[1] !== "workspaces" ||
		!["files", "git-status", "git-diff", "activity"].includes(segments[3] || "")
	) {
		return false;
	}

	const workspaceId = decodePathSegment(segments[2]);
	const workspace = workspaceId ? await lookup.findWorkspace(workspaceId) : undefined;
	if (!workspace) {
		notFound(response);
		return true;
	}
	if (method === "GET" && segments[3] === "files") {
		sendJson(response, 200, { files: await listWorkspaceFiles(workspace) });
		return true;
	}
	if (method === "GET" && segments[3] === "git-status") {
		sendJson(response, 200, { git: await getWorkspaceGitStatus(workspace) });
		return true;
	}
	if (method === "GET" && segments[3] === "git-diff") {
		sendJson(response, 200, { diff: await getWorkspaceGitDiff(workspace) });
		return true;
	}
	if (method === "GET" && segments[3] === "activity") {
		const sessions = await listSessionSummaries(workspace, undefined, new Set());
		sendJson(response, 200, {
			events: await workbenchEventStore.list({
				workspaceId: workspace.id,
				sessionIds: sessions.map((session) => session.id),
			}),
		});
		return true;
	}
	if (method === "POST" && segments[3] === "activity") {
		const sessions = await listSessionSummaries(workspace, undefined, new Set());
		const event = createClientAuditEvent(
			await readJson(context.request),
			workspace.id,
			new Set(sessions.map((session) => session.id)),
		);
		if (!event) {
			sendJson(response, 400, { error: "Invalid workbench activity event" });
			return true;
		}
		await workbenchEventStore.append(event);
		sendJson(response, 201, { event });
		return true;
	}
	notFound(response);
	return true;
}

function createClientAuditEvent(
	body: Record<string, unknown>,
	workspaceId: string,
	sessionIds: Set<string>,
): WorkbenchEvent | undefined {
	const type = body.type;
	const title = stringValue(body.title);
	const detail = stringValue(body.detail);
	const sessionId = stringValue(body.sessionId);
	const id = stringValue(body.id);
	if (type !== "error" || !title || !detail) return undefined;
	if (sessionId && !sessionIds.has(sessionId)) return undefined;
	return {
		id: id?.startsWith("client-error-") ? id.slice(0, 200) : `client-error-${Date.now()}`,
		type,
		title: title.slice(0, 160),
		detail: detail.slice(0, 1_000),
		createdAt: new Date().toISOString(),
		workspaceId,
		sessionId,
	};
}

function stringValue(value: unknown): string | undefined {
	return typeof value === "string" && value.trim() ? value.trim() : undefined;
}
