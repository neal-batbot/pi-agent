import type { PluginManifest, RuntimeResourceSummary } from "../shared/types.js";
import { pluginActionTrustText, runTrustedPluginActionRequest, viewPluginPanelRequest } from "./plugin-client.js";
import type { RuntimeResourceActionKind } from "./runtime-resource-actions.js";
import { runRuntimeResourceActionRequest } from "./runtime-resource-client.js";
import type { WorkbenchActionResult } from "./workbench-action-state.js";

type PostRequest = (path: string, init?: RequestInit) => Promise<unknown>;
type ConfirmPrompt = (message: string) => boolean;

export async function runTrustedPluginActionFromWorkbench(options: {
	actionId: string;
	confirmPrompt: ConfirmPrompt;
	createdAt: string;
	pluginId: string;
	plugins: readonly PluginManifest[];
	sessionId: string;
	workspaceId: string;
	post?: PostRequest;
}): Promise<WorkbenchActionResult> {
	const plugin = options.plugins.find((candidate) => candidate.id === options.pluginId);
	if (!options.confirmPrompt(pluginActionTrustText(plugin, options.actionId))) {
		return { status: "blocked", message: "Plugin action cancelled." };
	}
	return runTrustedPluginActionRequest({
		actionId: options.actionId,
		plugin,
		pluginId: options.pluginId,
		sessionId: options.sessionId,
		workspaceId: options.workspaceId,
		createdAt: options.createdAt,
		post: options.post,
	});
}

export async function viewPluginPanelFromWorkbench(options: {
	createdAt: string;
	panelId: string;
	pluginId: string;
	plugins: readonly PluginManifest[];
	sessionId: string;
	workspaceId: string;
	post?: PostRequest;
}): Promise<WorkbenchActionResult> {
	const plugin = options.plugins.find((candidate) => candidate.id === options.pluginId);
	return viewPluginPanelRequest({
		panelId: options.panelId,
		plugin,
		pluginId: options.pluginId,
		sessionId: options.sessionId,
		workspaceId: options.workspaceId,
		createdAt: options.createdAt,
		post: options.post,
	});
}

export async function runRuntimeResourceFromWorkbench(options: {
	createdAt: string;
	kind: RuntimeResourceActionKind;
	resource: RuntimeResourceSummary;
	sessionId: string;
	workspaceId: string;
	post?: PostRequest;
}): Promise<WorkbenchActionResult> {
	return runRuntimeResourceActionRequest({
		createdAt: options.createdAt,
		kind: options.kind,
		resource: options.resource,
		sessionId: options.sessionId,
		workspaceId: options.workspaceId,
		post: options.post,
	});
}
