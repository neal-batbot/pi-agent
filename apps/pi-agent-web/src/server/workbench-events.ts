import type { DaemonEvent, PackageActionResult, WorkbenchEvent } from "../shared/types.js";

interface AgentEventRecord {
	type?: unknown;
	name?: unknown;
	toolName?: unknown;
	tool_name?: unknown;
	command?: unknown;
	path?: unknown;
	message?: unknown;
	args?: unknown;
	arguments?: unknown;
	result?: unknown;
}

export function createPackageWorkbenchEvent(
	result: Partial<PackageActionResult>,
	workspaceId: string | undefined,
): WorkbenchEvent {
	const action = result.action || "update";
	const source = result.source || "runtime resources";
	return {
		id: createWorkbenchEventId("package"),
		type: "package",
		title: `${action} ${source}`,
		detail: [workspaceId && `workspace:${workspaceId}`, ...(result.events || [])].filter(Boolean).join(" | "),
		createdAt: new Date().toISOString(),
		workspaceId,
	};
}

export function createPluginActionWorkbenchEvent(options: {
	pluginId: string;
	actionId: string;
	sessionId: string;
	workspaceId?: string;
}): WorkbenchEvent {
	return {
		id: createWorkbenchEventId("plugin"),
		type: "plugin",
		title: `${options.pluginId}/${options.actionId}`,
		detail: `plugin:${options.pluginId}:action:${options.actionId}`,
		createdAt: new Date().toISOString(),
		workspaceId: options.workspaceId,
		sessionId: options.sessionId,
	};
}

export function createPluginActionErrorWorkbenchEvent(options: {
	pluginId: string;
	actionId: string;
	sessionId: string;
	message: string;
	workspaceId?: string;
}): WorkbenchEvent {
	return {
		id: createWorkbenchEventId("plugin-error"),
		type: "error",
		title: `${options.pluginId}/${options.actionId}`,
		detail: `plugin:${options.pluginId}:action:${options.actionId}:error:${options.message}`,
		createdAt: new Date().toISOString(),
		workspaceId: options.workspaceId,
		sessionId: options.sessionId,
	};
}

export function createPluginPanelWorkbenchEvent(options: {
	pluginId: string;
	panelId: string;
	workspaceId?: string;
	sessionId?: string;
}): WorkbenchEvent {
	return {
		id: createWorkbenchEventId("plugin-panel"),
		type: "plugin",
		title: `${options.pluginId}/${options.panelId}`,
		detail: `plugin:${options.pluginId}:panel:${options.panelId}`,
		createdAt: new Date().toISOString(),
		workspaceId: options.workspaceId,
		sessionId: options.sessionId,
	};
}

export function createRuntimeInterruptedWorkbenchEvent(options: {
	sessionId: string;
	message: string;
	workspaceId?: string;
}): WorkbenchEvent {
	return {
		id: createWorkbenchEventId("runtime-interrupted"),
		type: "error",
		title: "runtime interrupted",
		detail: options.message,
		createdAt: new Date().toISOString(),
		workspaceId: options.workspaceId,
		sessionId: options.sessionId,
	};
}

export function createSessionActionWorkbenchEvent(options: {
	action: "abort" | "stop" | "archive" | "restore";
	outcome: "completed" | "failed";
	sessionId: string;
	message?: string;
	workspaceId?: string;
}): WorkbenchEvent {
	const failed = options.outcome === "failed";
	return {
		id: createWorkbenchEventId(`session-${options.action}-${options.outcome}`),
		type: failed ? "error" : "message",
		title: failed ? `Session ${options.action} failed` : `Session ${options.action}`,
		detail: failed
			? options.message || "Session action failed"
			: `session:${options.sessionId}:action:${options.action}:completed`,
		createdAt: new Date().toISOString(),
		workspaceId: options.workspaceId,
		sessionId: options.sessionId,
	};
}

export function createDaemonWorkbenchEvent(event: DaemonEvent, workspaceId?: string): WorkbenchEvent {
	const payload = event.type === "agent_event" ? asAgentEventRecord(event.event) : undefined;
	return {
		id: createWorkbenchEventId(event.type),
		type: classifyDaemonEvent(event, payload),
		title: stringValue(payload?.type) || event.type,
		detail: daemonEventDetail(event, payload),
		createdAt: new Date().toISOString(),
		workspaceId,
		sessionId: event.sessionId,
	};
}

function classifyDaemonEvent(event: DaemonEvent, payload: AgentEventRecord | undefined): WorkbenchEvent["type"] {
	if (event.type === "runtime_error") return "error";
	if (event.type === "prompt_queued") return "message";
	if (event.type !== "agent_event") return "message";
	if (!payload) return "message";
	const toolName = stringValue(payload.toolName) || stringValue(payload.tool_name) || stringValue(payload.name) || "";
	const normalizedToolName = toolName.toLowerCase();
	if (normalizedToolName === "artifacts") return "artifact";
	if (commandDetail(payload) || normalizedToolName.includes("bash") || normalizedToolName.includes("terminal")) {
		return "terminal";
	}
	if (fileDetail(payload) && (normalizedToolName.includes("edit") || normalizedToolName.includes("write"))) {
		return "file";
	}
	if (toolName) return "tool";
	return "message";
}

function daemonEventDetail(event: DaemonEvent, payload: AgentEventRecord | undefined): string {
	if (event.type === "prompt_queued") return event.prompt;
	if (event.type === "runtime_error") return event.message;
	if (event.type === "extension_ui_request") return event.request.kind;
	if (!payload) return event.status;
	return (
		artifactDetail(payload) ||
		commandDetail(payload) ||
		fileDetail(payload) ||
		stringValue(payload.toolName) ||
		stringValue(payload.tool_name) ||
		stringValue(payload.name) ||
		messageRole(payload.message) ||
		event.status
	);
}

function commandDetail(payload: AgentEventRecord): string | undefined {
	const args = eventArguments(payload);
	const result = asRecord(payload.result);
	const details = asRecord(result?.details);
	return stringValue(payload.command) || stringValue(args?.command) || stringValue(details?.command);
}

function fileDetail(payload: AgentEventRecord): string | undefined {
	const args = eventArguments(payload);
	const result = asRecord(payload.result);
	const details = asRecord(result?.details);
	return (
		stringValue(payload.path) || stringValue(args?.path) || stringValue(args?.filePath) || stringValue(details?.path)
	);
}

function artifactDetail(payload: AgentEventRecord): string | undefined {
	const toolName = stringValue(payload.toolName) || stringValue(payload.tool_name) || stringValue(payload.name);
	if (toolName !== "artifacts") return undefined;
	const args = eventArguments(payload);
	const result = asRecord(payload.result);
	const details = asRecord(result?.details);
	const command = stringValue(args?.command) || stringValue(details?.command);
	const filename = stringValue(args?.filename) || stringValue(details?.filename);
	if (command && filename) return `${command} ${filename}`;
	return filename || toolName;
}

function eventArguments(payload: AgentEventRecord): Record<string, unknown> | undefined {
	return asRecord(payload.args) || asRecord(payload.arguments);
}

function messageRole(value: unknown): string | undefined {
	const record = asRecord(value);
	return stringValue(record?.role);
}

function asAgentEventRecord(value: unknown): AgentEventRecord | undefined {
	return asRecord(value);
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
	return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : undefined;
}

function stringValue(value: unknown): string | undefined {
	return typeof value === "string" ? value : undefined;
}

function createWorkbenchEventId(prefix: string): string {
	return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
