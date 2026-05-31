import type { RuntimeResourceSummary, WorkbenchEvent } from "../shared/types.js";
import { api } from "./api.js";
import { createScopedSessionPaths } from "./remote-session.js";
import {
	canInvokeRuntimeResource,
	createRuntimeResourcePrompt,
	createRuntimeResourceWorkbenchEvent,
	type RuntimeResourceActionKind,
} from "./runtime-resource-actions.js";
import { errorMessage } from "./workbench-audit.js";

type RuntimeResourcePost = (path: string, init?: RequestInit) => Promise<unknown>;

export type RuntimeResourceRunResult =
	| { message: string; status: "blocked" }
	| { event: WorkbenchEvent; status: "completed" }
	| { auditTitle: string; message: string; status: "failed" };

export async function runRuntimeResourceActionRequest(options: {
	createdAt: string;
	kind: RuntimeResourceActionKind;
	resource: RuntimeResourceSummary;
	sessionId: string;
	workspaceId: string;
	post?: RuntimeResourcePost;
}): Promise<RuntimeResourceRunResult> {
	if (!options.sessionId) {
		return { status: "blocked", message: "Select a session before using a runtime resource." };
	}
	if (!canInvokeRuntimeResource(options.kind, options.resource)) {
		return {
			status: "blocked",
			message: options.resource.enabled
				? `Runtime resource ${runtimeResourceName(options.resource)} is not prompt-invokable.`
				: `Runtime resource ${runtimeResourceName(options.resource)} is disabled.`,
		};
	}
	const post = options.post || ((path: string, init?: RequestInit) => api<unknown>(path, init));
	const paths = createScopedSessionPaths(options.workspaceId, options.sessionId);
	try {
		await post(paths.prompt, {
			method: "POST",
			body: JSON.stringify({ prompt: createRuntimeResourcePrompt(options.kind, options.resource) }),
		});
		return {
			status: "completed",
			event: createRuntimeResourceWorkbenchEvent({
				id: `runtime-resource-${options.kind}-${Date.parse(options.createdAt) || Date.now()}`,
				kind: options.kind,
				resource: options.resource,
				createdAt: options.createdAt,
				workspaceId: options.workspaceId,
				sessionId: options.sessionId,
			}),
		};
	} catch (error) {
		return {
			status: "failed",
			auditTitle: "Runtime resource action failed",
			message: errorMessage(error),
		};
	}
}

function runtimeResourceName(resource: RuntimeResourceSummary): string {
	const normalized = resource.path.replace(/\\/g, "/");
	const parts = normalized.split("/").filter(Boolean);
	return parts.at(-1) || resource.path;
}
