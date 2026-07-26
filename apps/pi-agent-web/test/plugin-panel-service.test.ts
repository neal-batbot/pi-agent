import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { viewTrustedPluginPanel } from "../src/server/plugin-panel-service.js";
import { WorkbenchEventStore } from "../src/server/workbench-event-store.js";
import type { PluginManifest } from "../src/shared/types.js";

describe("plugin panel service", () => {
	it("audits trusted panel views with permitted context only", async () => {
		const fixture = await createFixture();

		await expect(
			viewTrustedPluginPanel({
				body: { workspaceId: "workspace-1", sessionId: "session-1" },
				panelId: "workspace-info",
				pluginId: "assistant",
				plugins: [createManifest()],
				workbenchEventStore: fixture.events,
			}),
		).resolves.toEqual({
			status: "completed",
			panel: expect.objectContaining({ id: "workspace-info", title: "Workspace Info" }),
		});

		await expect(fixture.events.list({ workspaceId: "workspace-1" })).resolves.toEqual([
			expect.objectContaining({
				type: "plugin",
				title: "assistant/workspace-info",
				detail: "plugin:assistant:panel:workspace-info",
				workspaceId: "workspace-1",
			}),
		]);
	});

	it("requires active sessions for session-placed panels", async () => {
		const fixture = await createFixture();

		await expect(
			viewTrustedPluginPanel({
				body: { workspaceId: "workspace-1" },
				panelId: "session-trace",
				pluginId: "assistant",
				plugins: [createManifest()],
				workbenchEventStore: fixture.events,
			}),
		).resolves.toEqual({
			status: "invalid",
			error: "Session plugin panels require an active sessionId",
			pluginId: "assistant",
			panelId: "session-trace",
		});

		await expect(fixture.events.list()).resolves.toEqual([]);
	});

	it("rejects missing or untrusted panel slots", async () => {
		const fixture = await createFixture();

		await expect(
			viewTrustedPluginPanel({
				body: {},
				panelId: "missing",
				pluginId: "assistant",
				plugins: [createManifest()],
				workbenchEventStore: fixture.events,
			}),
		).resolves.toEqual({ status: "not-found" });
	});
});

async function createFixture(): Promise<{ events: WorkbenchEventStore }> {
	const dataDir = await mkdtemp(join(tmpdir(), "pi-agent-web-plugin-panel-service-"));
	return { events: new WorkbenchEventStore(join(dataDir, "events.jsonl")) };
}

function createManifest(): PluginManifest {
	return {
		id: "assistant",
		name: "Assistant",
		apiVersion: 1,
		panels: [
			{
				id: "workspace-info",
				title: "Workspace Info",
				placement: "workspace",
				trustLevel: "trusted",
				permissions: ["readWorkspace"],
				rendering: "manifest",
				description: "Shows workspace metadata.",
				links: [{ label: "Docs", url: "https://example.com/docs" }],
			},
			{
				id: "session-trace",
				title: "Session Trace",
				placement: "session",
				trustLevel: "trusted",
				permissions: ["readSession"],
				rendering: "manifest",
				links: [],
			},
		],
		actions: [],
		labels: [],
	};
}
