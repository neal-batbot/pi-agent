import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { WorkbenchEventStore } from "../src/server/workbench-event-store.js";

describe("WorkbenchEventStore", () => {
	it("appends and lists workbench events newest first", async () => {
		const dir = await mkdtemp(join(tmpdir(), "pi-agent-web-workbench-events-"));
		const store = new WorkbenchEventStore(join(dir, "events.jsonl"));

		await store.append({
			id: "newer-event",
			type: "package",
			title: "install npm:one",
			detail: "done",
			createdAt: "2026-05-26T00:01:00.000Z",
		});
		await store.append({
			id: "older-event",
			type: "terminal",
			title: "bash",
			detail: "done",
			createdAt: "2026-05-26T00:00:00.000Z",
		});

		expect(await store.list()).toEqual([
			expect.objectContaining({ id: "newer-event" }),
			expect.objectContaining({ id: "older-event" }),
		]);
	});

	it("filters workbench events by workspace and session", async () => {
		const dir = await mkdtemp(join(tmpdir(), "pi-agent-web-workbench-events-filter-"));
		const store = new WorkbenchEventStore(join(dir, "events.jsonl"));

		await store.append({
			id: "workspace-event",
			type: "package",
			title: "workspace event",
			detail: "done",
			createdAt: "2026-05-26T00:00:00.000Z",
			workspaceId: "workspace-1",
		});
		await store.append({
			id: "session-event",
			type: "message",
			title: "session event",
			detail: "done",
			createdAt: "2026-05-26T00:01:00.000Z",
			sessionId: "session-1",
		});
		await store.append({
			id: "other-event",
			type: "message",
			title: "other event",
			detail: "done",
			createdAt: "2026-05-26T00:02:00.000Z",
			workspaceId: "workspace-2",
		});

		expect(await store.list({ workspaceId: "workspace-1", sessionIds: ["session-1"] })).toEqual([
			expect.objectContaining({ id: "session-event" }),
			expect.objectContaining({ id: "workspace-event" }),
		]);
	});

	it("returns an empty list when the event file does not exist", async () => {
		const dir = await mkdtemp(join(tmpdir(), "pi-agent-web-workbench-events-empty-"));
		const store = new WorkbenchEventStore(join(dir, "missing.jsonl"));

		expect(await store.list()).toEqual([]);
	});

	it("skips corrupted or invalid JSONL rows", async () => {
		const dir = await mkdtemp(join(tmpdir(), "pi-agent-web-workbench-events-corrupt-"));
		const file = join(dir, "events.jsonl");
		const store = new WorkbenchEventStore(file);
		await writeFile(
			file,
			[
				JSON.stringify({
					id: "valid-event",
					type: "artifact",
					title: "tool_execution_end",
					detail: "create demo.html",
					createdAt: "2026-05-26T00:00:00.000Z",
				}),
				"{not json",
				JSON.stringify({ id: "invalid-event", type: "unknown", title: "bad" }),
				"",
			].join("\n"),
			"utf8",
		);

		expect(await store.list()).toEqual([expect.objectContaining({ id: "valid-event", type: "artifact" })]);
	});
});
