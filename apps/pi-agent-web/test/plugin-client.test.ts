import { describe, expect, it } from "vitest";
import {
	pluginActionLabel,
	pluginActionTrustText,
	pluginPanelLabel,
	runTrustedPluginActionRequest,
	viewPluginPanelRequest,
} from "../src/client/plugin-client.js";
import type { PluginManifest } from "../src/shared/types.js";

describe("plugin client helpers", () => {
	it("derives plugin action and panel labels with trust text", () => {
		const plugin = createPlugin();

		expect(pluginActionLabel(plugin, "summarize")).toBe("Fixture Plugin / Summarize");
		expect(pluginPanelLabel(plugin, "workspace-info")).toBe("Fixture Plugin / Workspace Info");
		expect(pluginActionTrustText(plugin, "summarize")).toBe(
			"Run trusted plugin action Fixture Plugin / Summarize?\n\nPermissions: readSession, runSessionPrompt",
		);
	});

	it("posts trusted plugin actions and returns Workbench audit events", async () => {
		const calls: Array<{ path: string; init?: RequestInit }> = [];

		await expect(
			runTrustedPluginActionRequest({
				actionId: "summarize",
				plugin: createPlugin(),
				pluginId: "fixture",
				sessionId: "session-1",
				workspaceId: "workspace/one",
				createdAt: "2026-05-31T00:00:01.000Z",
				post: async (path, init) => {
					calls.push({ path, init });
				},
			}),
		).resolves.toEqual({
			status: "completed",
			event: {
				id: `plugin-fixture-summarize-${Date.parse("2026-05-31T00:00:01.000Z")}`,
				type: "plugin",
				title: "Fixture Plugin / Summarize",
				detail: "plugin:fixture:action:summarize",
				createdAt: "2026-05-31T00:00:01.000Z",
				workspaceId: "workspace/one",
				sessionId: "session-1",
			},
		});

		expect(calls).toEqual([
			{
				path: "/api/plugins/fixture/actions/summarize",
				init: {
					method: "POST",
					body: JSON.stringify({
						workspaceId: "workspace/one",
						sessionId: "session-1",
						trustAccepted: true,
					}),
				},
			},
		]);
	});

	it("posts plugin panel views and returns Workbench audit events", async () => {
		const calls: Array<{ path: string; init?: RequestInit }> = [];

		await expect(
			viewPluginPanelRequest({
				panelId: "workspace-info",
				plugin: createPlugin(),
				pluginId: "fixture",
				sessionId: "session-1",
				workspaceId: "workspace-1",
				createdAt: "2026-05-31T00:00:02.000Z",
				post: async (path, init) => {
					calls.push({ path, init });
				},
			}),
		).resolves.toEqual({
			status: "completed",
			event: {
				id: `plugin-panel-fixture-workspace-info-${Date.parse("2026-05-31T00:00:02.000Z")}`,
				type: "plugin",
				title: "Fixture Plugin / Workspace Info",
				detail: "plugin:fixture:panel:workspace-info",
				createdAt: "2026-05-31T00:00:02.000Z",
				workspaceId: "workspace-1",
				sessionId: "session-1",
			},
		});

		expect(calls).toEqual([
			{
				path: "/api/plugins/fixture/panels/workspace-info",
				init: {
					method: "POST",
					body: JSON.stringify({ workspaceId: "workspace-1", sessionId: "session-1" }),
				},
			},
		]);
	});

	it("normalizes plugin failures for UI audit handling", async () => {
		await expect(
			runTrustedPluginActionRequest({
				actionId: "summarize",
				plugin: createPlugin(),
				pluginId: "fixture",
				sessionId: "session-1",
				workspaceId: "workspace-1",
				createdAt: "2026-05-31T00:00:00.000Z",
				post: async () => {
					throw new Error("plugin unavailable");
				},
			}),
		).resolves.toEqual({
			status: "failed",
			auditTitle: "Plugin action failed",
			message: "plugin unavailable",
		});
	});
});

function createPlugin(): PluginManifest {
	return {
		id: "fixture",
		name: "Fixture Plugin",
		apiVersion: 1,
		labels: [],
		panels: [
			{
				id: "workspace-info",
				title: "Workspace Info",
				placement: "workspace",
				trustLevel: "trusted",
				permissions: ["readWorkspace"],
				rendering: "manifest",
				links: [],
			},
		],
		actions: [
			{
				id: "summarize",
				title: "Summarize",
				placement: "session",
				trustLevel: "trusted",
				permissions: ["readSession", "runSessionPrompt"],
			},
		],
	};
}
