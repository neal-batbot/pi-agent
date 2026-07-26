import { describe, expect, it } from "vitest";
import {
	runRuntimeResourceFromWorkbench,
	runTrustedPluginActionFromWorkbench,
	viewPluginPanelFromWorkbench,
} from "../src/client/workbench-command-client.js";
import type { PluginManifest, RuntimeResourceSummary } from "../src/shared/types.js";

describe("workbench command client", () => {
	it("requires explicit confirmation before running trusted plugin actions", async () => {
		const calls: Array<{ path: string; init?: RequestInit }> = [];

		await expect(
			runTrustedPluginActionFromWorkbench({
				actionId: "summarize",
				confirmPrompt: () => false,
				createdAt: "2026-06-01T00:00:00.000Z",
				pluginId: "fixture",
				plugins: [createPlugin()],
				sessionId: "session-1",
				workspaceId: "workspace-1",
				post: async (path, init) => {
					calls.push({ path, init });
				},
			}),
		).resolves.toEqual({ status: "blocked", message: "Plugin action cancelled." });

		expect(calls).toEqual([]);
	});

	it("runs confirmed plugin actions through the scoped plugin API", async () => {
		const calls: Array<{ path: string; init?: RequestInit }> = [];
		const prompts: string[] = [];

		await expect(
			runTrustedPluginActionFromWorkbench({
				actionId: "summarize",
				confirmPrompt: (message) => {
					prompts.push(message);
					return true;
				},
				createdAt: "2026-06-01T00:00:01.000Z",
				pluginId: "fixture",
				plugins: [createPlugin()],
				sessionId: "session-1",
				workspaceId: "workspace-1",
				post: async (path, init) => {
					calls.push({ path, init });
				},
			}),
		).resolves.toEqual({
			status: "completed",
			event: expect.objectContaining({
				type: "plugin",
				title: "Fixture Plugin / Summarize",
				detail: "plugin:fixture:action:summarize",
				sessionId: "session-1",
				workspaceId: "workspace-1",
			}),
		});

		expect(prompts).toEqual([
			"Run trusted plugin action Fixture Plugin / Summarize?\n\nPermissions: readSession, runSessionPrompt",
		]);
		expect(calls).toEqual([
			{
				path: "/api/plugins/fixture/actions/summarize",
				init: {
					method: "POST",
					body: JSON.stringify({ workspaceId: "workspace-1", sessionId: "session-1", trustAccepted: true }),
				},
			},
		]);
	});

	it("views plugin panels through declarative panel API", async () => {
		const calls: Array<{ path: string; init?: RequestInit }> = [];

		await expect(
			viewPluginPanelFromWorkbench({
				createdAt: "2026-06-01T00:00:02.000Z",
				panelId: "workspace-info",
				pluginId: "fixture",
				plugins: [createPlugin()],
				sessionId: "session-1",
				workspaceId: "workspace-1",
				post: async (path, init) => {
					calls.push({ path, init });
				},
			}),
		).resolves.toEqual({
			status: "completed",
			event: expect.objectContaining({
				type: "plugin",
				title: "Fixture Plugin / Workspace Info",
				detail: "plugin:fixture:panel:workspace-info",
			}),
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

	it("runs prompt-addressable runtime resources through the selected session", async () => {
		const calls: Array<{ path: string; init?: RequestInit }> = [];

		await expect(
			runRuntimeResourceFromWorkbench({
				createdAt: "2026-06-01T00:00:03.000Z",
				kind: "skill",
				resource: createRuntimeResource(),
				sessionId: "session-1",
				workspaceId: "workspace-1",
				post: async (path, init) => {
					calls.push({ path, init });
				},
			}),
		).resolves.toEqual({
			status: "completed",
			event: expect.objectContaining({
				type: "plugin",
				title: "Use skill SKILL.md",
				detail: "runtime-resource:skill:/project/.pi/skills/planner/SKILL.md",
			}),
		});

		expect(calls).toEqual([
			{
				path: "/api/workspaces/workspace-1/sessions/session-1/prompt",
				init: {
					method: "POST",
					body: JSON.stringify({
						prompt:
							"Use the Pi skill resource SKILL.md from /project/.pi/skills/planner/SKILL.md for the next response.",
					}),
				},
			},
		]);
	});
});

function createPlugin(): PluginManifest {
	return {
		id: "fixture",
		name: "Fixture Plugin",
		apiVersion: 1,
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
				prompt: "Summarize the current session.",
			},
		],
		labels: [],
	};
}

function createRuntimeResource(): RuntimeResourceSummary {
	return {
		path: "/project/.pi/skills/planner/SKILL.md",
		enabled: true,
		source: "npm:fixture",
		scope: "project",
		origin: "package",
	};
}
