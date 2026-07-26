import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ProjectStore } from "../src/server/project-store.js";

describe("ProjectStore", () => {
	let dir: string;
	let projectPath: string;

	beforeEach(async () => {
		dir = await mkdtemp(join(tmpdir(), "pi-agent-web-projects-"));
		projectPath = await mkdtemp(join(tmpdir(), "pi-agent-web-project-"));
	});

	afterEach(async () => {
		await rm(dir, { recursive: true, force: true });
		await rm(projectPath, { recursive: true, force: true });
	});

	it("creates and persists projects", async () => {
		const store = new ProjectStore(join(dir, "projects.json"));

		const created = await store.create({ name: "Pi Agent", path: projectPath });
		const listed = await store.list();

		expect(listed).toHaveLength(1);
		expect(listed[0]).toMatchObject({
			id: created.id,
			name: "Pi Agent",
			path: projectPath,
		});
		expect(JSON.parse(await readFile(join(dir, "projects.json"), "utf8"))).toMatchObject({
			projects: [expect.objectContaining({ id: created.id })],
		});
	});

	it("rejects duplicate project paths", async () => {
		const store = new ProjectStore(join(dir, "projects.json"));

		await store.create({ name: "First", path: projectPath });
		await expect(store.create({ name: "Second", path: projectPath })).rejects.toThrow("already exists");
	});

	it("deletes projects by id", async () => {
		const store = new ProjectStore(join(dir, "projects.json"));
		const created = await store.create({ name: "Pi Agent", path: projectPath });

		await store.delete(created.id);

		expect(await store.list()).toEqual([]);
	});
});
