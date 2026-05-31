import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { setPackageEnabledWithAudit } from "../src/server/package-settings-actions.js";
import { WorkbenchEventStore } from "../src/server/workbench-event-store.js";

describe("package settings actions", () => {
	it("updates package enabled state and persists an audit event", async () => {
		const dir = await mkdtemp(join(tmpdir(), "pi-agent-web-package-settings-action-"));
		const settingsFile = join(dir, "settings.json");
		const eventStore = new WorkbenchEventStore(join(dir, "events.jsonl"));
		await writeFile(settingsFile, JSON.stringify({ packages: ["npm:pi-subagents"] }));

		await expect(
			setPackageEnabledWithAudit({
				settingsFile,
				source: "npm:pi-subagents",
				scope: "project",
				enabled: false,
				workspaceId: "workspace-1",
				workbenchEventStore: eventStore,
			}),
		).resolves.toMatchObject({
			result: { action: "disable", source: "npm:pi-subagents", scope: "project" },
			packages: [expect.objectContaining({ source: "npm:pi-subagents", enabled: false })],
		});

		await expect(eventStore.list({ workspaceId: "workspace-1" })).resolves.toEqual([
			expect.objectContaining({
				type: "package",
				title: "disable npm:pi-subagents",
				detail: "workspace:workspace-1 | package:disable:npm:pi-subagents",
			}),
		]);
	});
});
