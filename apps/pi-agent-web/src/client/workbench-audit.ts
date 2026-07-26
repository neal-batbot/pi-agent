import type { WorkbenchEvent } from "../shared/types.js";
import { api } from "./api.js";

type WorkbenchEventPost = (path: string, init?: RequestInit) => Promise<unknown>;

export function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

export function createClientErrorWorkbenchEvent(title: string, error: unknown, createdAt: string): WorkbenchEvent {
	const detail = errorMessage(error);
	return {
		id: `client-error-${title}-${detail}`,
		type: "error",
		title,
		detail,
		createdAt,
	};
}

export function mergeWorkbenchEvents(
	currentEvents: WorkbenchEvent[],
	incomingEvents: WorkbenchEvent[],
): WorkbenchEvent[] {
	const localEvents = currentEvents.filter((event) => event.id.startsWith("client-"));
	const localIds = new Set(localEvents.map((event) => event.id));
	return [...localEvents, ...incomingEvents.filter((event) => !localIds.has(event.id))].slice(0, 80);
}

export async function persistClientWorkbenchEvent(options: {
	event: WorkbenchEvent;
	sessionId: string;
	workspaceId: string;
	post?: WorkbenchEventPost;
}): Promise<void> {
	const post = options.post || ((path: string, init?: RequestInit) => api<unknown>(path, init));
	await post(`/api/workspaces/${encodeURIComponent(options.workspaceId)}/activity`, {
		method: "POST",
		body: JSON.stringify({
			id: options.event.id,
			type: options.event.type,
			title: options.event.title,
			detail: options.event.detail,
			sessionId: options.sessionId || undefined,
		}),
	});
}
