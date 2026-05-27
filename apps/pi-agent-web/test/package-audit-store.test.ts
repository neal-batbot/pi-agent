import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PackageAuditStore } from "../src/server/package-audit-store.js";

describe("PackageAuditStore", () => {
	it("appends and lists package workbench events newest first", async () => {
		const dir = await mkdtemp(join(tmpdir(), "pi-agent-web-package-audit-"));
		const store = new PackageAuditStore(join(dir, "audit.jsonl"));

		await store.append({
			id: "event-1",
			type: "package",
			title: "install npm:one",
			detail: "done",
			createdAt: "2026-05-26T00:00:00.000Z",
		});
		await store.append({
			id: "event-2",
			type: "package",
			title: "reload runtime resources",
			detail: "done",
			createdAt: "2026-05-26T00:01:00.000Z",
		});

		expect(await store.list()).toEqual([
			expect.objectContaining({ id: "event-2" }),
			expect.objectContaining({ id: "event-1" }),
		]);
	});

	it("returns an empty list when the audit file does not exist", async () => {
		const dir = await mkdtemp(join(tmpdir(), "pi-agent-web-package-audit-empty-"));
		const store = new PackageAuditStore(join(dir, "missing.jsonl"));

		expect(await store.list()).toEqual([]);
	});
});
