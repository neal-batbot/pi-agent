import type { RuntimeResourceSummary, WorkbenchEvent } from "../shared/types.js";
import { resourceDisplayName } from "./resource-display.js";

export type RuntimeResourceActionKind = "extension" | "skill" | "prompt" | "theme" | "agent" | "command";

export function canInvokeRuntimeResource(kind: RuntimeResourceActionKind, resource: RuntimeResourceSummary): boolean {
	return resource.enabled && isPromptAddressableRuntimeResource(kind);
}

export function runtimeResourceActionLabel(kind: RuntimeResourceActionKind, resource: RuntimeResourceSummary): string {
	if (!resource.enabled) return "Disabled";
	return isPromptAddressableRuntimeResource(kind) ? "Use" : "Runtime only";
}

function isPromptAddressableRuntimeResource(kind: RuntimeResourceActionKind): boolean {
	return kind === "skill" || kind === "prompt" || kind === "agent" || kind === "command";
}

export function createRuntimeResourcePrompt(kind: RuntimeResourceActionKind, resource: RuntimeResourceSummary): string {
	const label = resourceDisplayName(resource.path);
	if (kind === "skill") {
		return `Use the Pi skill resource ${label} from ${resource.path} for the next response.`;
	}
	if (kind === "prompt") {
		return `Use the Pi prompt resource ${label} from ${resource.path} for the next response.`;
	}
	if (kind === "command") {
		return `Run the Pi command resource ${label} from ${resource.path}.`;
	}
	return `Use the Pi ${kind} resource ${label} from ${resource.path}.`;
}

export function createRuntimeResourceWorkbenchEvent(options: {
	id: string;
	kind: RuntimeResourceActionKind;
	resource: RuntimeResourceSummary;
	createdAt: string;
	workspaceId?: string;
	sessionId?: string;
}): WorkbenchEvent {
	return {
		id: options.id,
		type: "plugin",
		title: `Use ${options.kind} ${resourceDisplayName(options.resource.path)}`,
		detail: `runtime-resource:${options.kind}:${options.resource.path}`,
		createdAt: options.createdAt,
		workspaceId: options.workspaceId,
		sessionId: options.sessionId,
	};
}
