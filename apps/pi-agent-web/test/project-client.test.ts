import { describe, expect, it } from "vitest";
import {
	createProjectRequest,
	deleteProjectRequest,
	projectDeleteTrustText,
	projectNameFromPath,
	shouldClearShellForDeletedProject,
} from "../src/client/project-client.js";

describe("project client helpers", () => {
	it("derives project names from filesystem paths", () => {
		expect(projectNameFromPath("/Users/neal/work/pi-agent")).toBe("pi-agent");
		expect(projectNameFromPath("/Users/neal/work/pi-agent/")).toBe("pi-agent");
		expect(projectNameFromPath("C:\\Users\\neal\\work\\pi-agent")).toBe("pi-agent");
		expect(projectNameFromPath("relative-project")).toBe("relative-project");
	});

	it("creates projects with trimmed paths and derived names", async () => {
		const calls: Array<{ path: string; init?: RequestInit }> = [];

		await expect(
			createProjectRequest({
				path: " /Users/neal/work/pi-agent ",
				post: async (path, init) => {
					calls.push({ path, init });
				},
			}),
		).resolves.toEqual({ status: "completed" });

		expect(calls).toEqual([
			{
				path: "/api/projects",
				init: {
					method: "POST",
					body: JSON.stringify({ path: "/Users/neal/work/pi-agent", name: "pi-agent" }),
				},
			},
		]);
	});

	it("skips blank project paths before posting", async () => {
		const calls: string[] = [];

		await expect(
			createProjectRequest({
				path: "  ",
				post: async (path) => {
					calls.push(path);
				},
			}),
		).resolves.toEqual({ status: "skipped" });
		expect(calls).toEqual([]);
	});

	it("deletes projects through the scoped project endpoint", async () => {
		const calls: Array<{ path: string; init?: RequestInit }> = [];

		await expect(
			deleteProjectRequest({
				projectId: "project/one",
				post: async (path, init) => {
					calls.push({ path, init });
				},
			}),
		).resolves.toEqual({ status: "completed" });

		expect(calls).toEqual([
			{
				path: "/api/projects/project%2Fone",
				init: { method: "DELETE" },
			},
		]);
	});

	it("normalizes mutation failures", async () => {
		await expect(
			deleteProjectRequest({
				projectId: "project-1",
				post: async () => {
					throw new Error("project unavailable");
				},
			}),
		).resolves.toEqual({ status: "failed", message: "project unavailable" });
	});

	it("identifies when deleting a project should clear selected shell state", () => {
		expect(shouldClearShellForDeletedProject("project-1", "project-1")).toBe(true);
		expect(shouldClearShellForDeletedProject("project-1", "project-2")).toBe(false);
		expect(projectDeleteTrustText({ name: "Pi Agent" })).toBe(
			"Delete project Pi Agent from Pi Agent Web? Sessions on disk are not deleted.",
		);
	});
});
