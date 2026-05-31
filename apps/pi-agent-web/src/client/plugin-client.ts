import type { PluginManifest, WorkbenchEvent } from "../shared/types.js";
import { api } from "./api.js";
import { errorMessage } from "./workbench-audit.js";

type PluginPost = (path: string, init?: RequestInit) => Promise<unknown>;

export type PluginClientResult =
	| { event: WorkbenchEvent; status: "completed" }
	| { auditTitle: string; message: string; status: "failed" };

export function pluginActionLabel(plugin: PluginManifest | undefined, actionId: string): string {
	const action = plugin?.actions.find((candidate) => candidate.id === actionId);
	return [plugin?.name || plugin?.id || "unknown plugin", action?.title || actionId].join(" / ");
}

export function pluginPanelLabel(plugin: PluginManifest | undefined, panelId: string): string {
	const panel = plugin?.panels.find((candidate) => candidate.id === panelId);
	return [plugin?.name || plugin?.id || "unknown plugin", panel?.title || panelId].join(" / ");
}

export function pluginActionTrustText(plugin: PluginManifest | undefined, actionId: string): string {
	const label = pluginActionLabel(plugin, actionId);
	const permissions =
		plugin?.actions.find((candidate) => candidate.id === actionId)?.permissions.join(", ") || "unknown permissions";
	return `Run trusted plugin action ${label}?\n\nPermissions: ${permissions}`;
}

export async function runTrustedPluginActionRequest(options: {
	actionId: string;
	plugin: PluginManifest | undefined;
	pluginId: string;
	sessionId: string;
	workspaceId: string;
	createdAt: string;
	post?: PluginPost;
}): Promise<PluginClientResult> {
	const post = options.post || ((path: string, init?: RequestInit) => api<unknown>(path, init));
	try {
		await post(
			`/api/plugins/${encodeURIComponent(options.pluginId)}/actions/${encodeURIComponent(options.actionId)}`,
			{
				method: "POST",
				body: JSON.stringify({
					workspaceId: options.workspaceId,
					sessionId: options.sessionId,
					trustAccepted: true,
				}),
			},
		);
		return {
			status: "completed",
			event: createPluginWorkbenchEvent({
				id: `plugin-${options.pluginId}-${options.actionId}-${Date.parse(options.createdAt) || Date.now()}`,
				title: pluginActionLabel(options.plugin, options.actionId),
				detail: `plugin:${options.pluginId}:action:${options.actionId}`,
				createdAt: options.createdAt,
				workspaceId: options.workspaceId,
				sessionId: options.sessionId,
			}),
		};
	} catch (error) {
		return {
			status: "failed",
			auditTitle: "Plugin action failed",
			message: errorMessage(error),
		};
	}
}

export async function viewPluginPanelRequest(options: {
	panelId: string;
	plugin: PluginManifest | undefined;
	pluginId: string;
	sessionId: string;
	workspaceId: string;
	createdAt: string;
	post?: PluginPost;
}): Promise<PluginClientResult> {
	const post = options.post || ((path: string, init?: RequestInit) => api<unknown>(path, init));
	try {
		await post(`/api/plugins/${encodeURIComponent(options.pluginId)}/panels/${encodeURIComponent(options.panelId)}`, {
			method: "POST",
			body: JSON.stringify({
				workspaceId: options.workspaceId,
				sessionId: options.sessionId,
			}),
		});
		return {
			status: "completed",
			event: createPluginWorkbenchEvent({
				id: `plugin-panel-${options.pluginId}-${options.panelId}-${Date.parse(options.createdAt) || Date.now()}`,
				title: pluginPanelLabel(options.plugin, options.panelId),
				detail: `plugin:${options.pluginId}:panel:${options.panelId}`,
				createdAt: options.createdAt,
				workspaceId: options.workspaceId,
				sessionId: options.sessionId,
			}),
		};
	} catch (error) {
		return {
			status: "failed",
			auditTitle: "Plugin panel failed",
			message: errorMessage(error),
		};
	}
}

function createPluginWorkbenchEvent(options: {
	id: string;
	title: string;
	detail: string;
	createdAt: string;
	workspaceId?: string;
	sessionId?: string;
}): WorkbenchEvent {
	return {
		id: options.id,
		type: "plugin",
		title: options.title,
		detail: options.detail,
		createdAt: options.createdAt,
		workspaceId: options.workspaceId,
		sessionId: options.sessionId,
	};
}
