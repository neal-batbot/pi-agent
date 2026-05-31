import type { DaemonEvent } from "../shared/types.js";

export type ActivityFilter =
	| "all"
	| "messages"
	| "tools"
	| "files"
	| "terminal"
	| "artifacts"
	| "packages"
	| "plugins"
	| "errors";

interface AgentTextContent {
	type?: string;
	text?: string;
}

export interface AgentEventPayload {
	type?: string;
	name?: string;
	toolName?: string;
	command?: string;
	path?: string;
	args?: Record<string, unknown>;
	arguments?: Record<string, unknown>;
	result?: Record<string, unknown>;
	message?: {
		role?: string;
		content?: AgentTextContent[];
		model?: string;
		provider?: string;
	};
}

export function getAgentPayload(event: DaemonEvent): AgentEventPayload | undefined {
	if (event.type !== "agent_event") return undefined;
	const payload = asRecord(event.event);
	if (!payload) return undefined;
	const messageRecord = asRecord(payload.message);
	const content = Array.isArray(messageRecord?.content)
		? messageRecord.content.reduce<AgentTextContent[]>((parts, part) => {
				const record = asRecord(part);
				if (record) parts.push({ type: asString(record.type), text: asString(record.text) });
				return parts;
			}, [])
		: undefined;
	return {
		type: asString(payload.type),
		name: asString(payload.name),
		toolName: asString(payload.toolName) || asString(payload.tool_name),
		command: asString(payload.command),
		path: asString(payload.path),
		args: asRecord(payload.args),
		arguments: asRecord(payload.arguments),
		result: asRecord(payload.result),
		message: messageRecord
			? {
					role: asString(messageRecord.role),
					content,
					model: asString(messageRecord.model),
					provider: asString(messageRecord.provider),
				}
			: undefined,
	};
}

export function isArtifactDaemonEvent(event: DaemonEvent): boolean {
	const payload = getAgentPayload(event);
	return payload?.toolName === "artifacts" || payload?.name === "artifacts";
}

export function getArtifactDaemonDetail(event: DaemonEvent): string {
	const payload = getAgentPayload(event);
	if (!payload) return event.status;
	const args = payload.args || payload.arguments;
	const details = asRecord(payload.result?.details);
	const command = asString(args?.command) || asString(details?.command);
	const filename = asString(args?.filename) || asString(details?.filename);
	if (command && filename) return `${command} ${filename}`;
	return filename || payload.command || payload.toolName || payload.name || event.status;
}

export function getActivityEvents(events: DaemonEvent[], filter: ActivityFilter): DaemonEvent[] {
	return events.filter((event) => matchesActivityFilter(event, filter)).slice(-100);
}

export function getTerminalEvents(events: DaemonEvent[]): DaemonEvent[] {
	return events.filter(isTerminalDaemonEvent).slice(-16);
}

export function matchesActivityFilter(event: DaemonEvent, filter: ActivityFilter): boolean {
	if (filter === "all") return true;
	if (filter === "errors") return event.type === "runtime_error";
	if (event.type === "prompt_queued") return filter === "messages";
	if (event.type !== "agent_event") return false;
	const payload = getAgentPayload(event);
	const eventType = payload?.type || "";
	const name = `${payload?.toolName || ""} ${payload?.name || ""}`.toLowerCase();
	if (filter === "messages") return eventType.startsWith("message") || eventType.startsWith("turn");
	if (filter === "artifacts") return name.includes("artifacts");
	if (filter === "tools") return eventType.includes("tool") || name.length > 1;
	if (filter === "files") return Boolean(payload?.path) || name.includes("edit") || name.includes("write");
	return isTerminalDaemonEvent(event);
}

function isTerminalDaemonEvent(event: DaemonEvent): boolean {
	const payload = getAgentPayload(event);
	const name = `${payload?.toolName || ""} ${payload?.name || ""}`.toLowerCase();
	return Boolean(payload?.command || name.includes("bash") || name.includes("terminal"));
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
	return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : undefined;
}

function asString(value: unknown): string | undefined {
	return typeof value === "string" ? value : undefined;
}
