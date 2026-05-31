import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ProjectStore } from "../src/server/project-store.js";
import { createProjectLookup, handleProjectRoutes } from "../src/server/routes/projects.js";
import { asRecord, createApiContext, createJsonResponse } from "./e2e/fixtures.js";

describe("project routes", () => {
	it("deletes projects and returns 404 for missing deletes", async () => {
		const dataDir = await mkdtemp(join(tmpdir(), "pi-agent-web-project-routes-data-"));
		const projectDir = await mkdtemp(join(tmpdir(), "pi-agent-web-project-routes-project-"));
		const store = new ProjectStore(join(dataDir, "projects.json"));
		const lookup = createProjectLookup(store);

		const createResponse = createJsonResponse();
		await expect(
			handleProjectRoutes(
				createApiContext("POST", "/api/projects", createResponse.response, {
					name: "Project",
					path: projectDir,
				}),
				store,
				lookup,
			),
		).resolves.toBe(true);
		const project = asRecord(asRecord(createResponse.readBody()).project);

		const deleteResponse = createJsonResponse();
		await expect(
			handleProjectRoutes(
				createApiContext("DELETE", `/api/projects/${project.id}`, deleteResponse.response),
				store,
				lookup,
			),
		).resolves.toBe(true);

		expect(deleteResponse.status()).toBe(200);
		expect(deleteResponse.readBody()).toEqual({ ok: true });
		await expect(store.list()).resolves.toEqual([]);

		const missingResponse = createJsonResponse();
		await expect(
			handleProjectRoutes(
				createApiContext("DELETE", `/api/projects/${project.id}`, missingResponse.response),
				store,
				lookup,
			),
		).resolves.toBe(true);
		expect(missingResponse.status()).toBe(404);
	});
});
