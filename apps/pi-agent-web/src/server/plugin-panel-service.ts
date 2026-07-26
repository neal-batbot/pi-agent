import type { PluginManifest, PluginPanel } from "../shared/types.js";
import type { WorkbenchEventStore } from "./workbench-event-store.js";
import { createPluginPanelWorkbenchEvent } from "./workbench-events.js";

export type PluginPanelViewResult =
	| { panel: PluginPanel; status: "completed" }
	| { error: string; pluginId: string; panelId: string; status: "invalid" }
	| { status: "not-found" };

export async function viewTrustedPluginPanel(options: {
	body: Record<string, unknown>;
	panelId: string;
	pluginId: string;
	plugins: readonly PluginManifest[];
	workbenchEventStore: WorkbenchEventStore;
}): Promise<PluginPanelViewResult> {
	const plugin = options.plugins.find((candidate) => candidate.id === options.pluginId);
	const panel = plugin?.panels.find(
		(candidate) => candidate.id === options.panelId && candidate.trustLevel === "trusted",
	);
	if (!plugin || !panel) return { status: "not-found" };
	const workspaceId =
		typeof options.body.workspaceId === "string" && panel.permissions.includes("readWorkspace")
			? options.body.workspaceId
			: undefined;
	const sessionId =
		typeof options.body.sessionId === "string" && panel.permissions.includes("readSession")
			? options.body.sessionId
			: undefined;
	if (panel.placement === "session" && !sessionId) {
		return {
			status: "invalid",
			error: "Session plugin panels require an active sessionId",
			pluginId: options.pluginId,
			panelId: options.panelId,
		};
	}
	await options.workbenchEventStore.append(
		createPluginPanelWorkbenchEvent({ pluginId: options.pluginId, panelId: options.panelId, workspaceId, sessionId }),
	);
	return { status: "completed", panel };
}
