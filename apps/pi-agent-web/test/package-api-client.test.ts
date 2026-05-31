import { describe, expect, it } from "vitest";
import {
	cancelPackageJobRequest,
	installPackageRequest,
	loadInstalledPackagesRequest,
	loadPackageCatalogRequest,
	loadPackageDetailsRequest,
	loadPackageJobsRequest,
	loadRuntimeResourcesRequest,
	reloadPackageResourcesRequest,
	removePackageRequest,
	setPackageEnabledRequest,
	updatePackageRequest,
} from "../src/client/package-api-client.js";
import type {
	InstalledPackage,
	PackageActionResult,
	PackageCatalogResponse,
	PackageJob,
	PackageSummary,
	RuntimeResourcesResponse,
} from "../src/shared/types.js";

describe("package api client", () => {
	it("builds package catalog query parameters", async () => {
		const calls: string[] = [];
		const catalog = createCatalogResponse();

		await expect(
			loadPackageCatalogRequest({
				query: " skill ",
				type: "extension",
				page: 3,
				get: async (path) => {
					calls.push(path);
					return catalog;
				},
			}),
		).resolves.toEqual(catalog);

		expect(calls).toEqual(["/api/packages/catalog?query=skill&type=extension&page=3"]);
	});

	it("loads installed packages with scope and optional workspace", async () => {
		const calls: string[] = [];
		const installed = [createInstalledPackage()];

		await expect(
			loadInstalledPackagesRequest({
				scope: "project",
				workspaceId: "workspace/one",
				get: async (path) => {
					calls.push(path);
					return { packages: installed };
				},
			}),
		).resolves.toEqual(installed);

		expect(calls).toEqual(["/api/packages/installed?scope=project&workspaceId=workspace%2Fone"]);
	});

	it("loads jobs, runtime resources, and package details through stable endpoints", async () => {
		const calls: string[] = [];
		const job = createPackageJob("job-1");
		const resources: RuntimeResourcesResponse = {
			extensions: [],
			skills: [],
			prompts: [],
			themes: [],
			agents: [],
			commands: [],
		};
		const pkg = createPackage("pkg/name");
		const get = async (path: string) => {
			calls.push(path);
			if (path === "/api/packages/jobs") return { jobs: [job] };
			if (path === "/api/runtime/resources?workspaceId=workspace%2Fone") return { resources };
			return { package: pkg };
		};

		await expect(loadPackageJobsRequest({ get })).resolves.toEqual([job]);
		await expect(loadRuntimeResourcesRequest({ workspaceId: "workspace/one", get })).resolves.toEqual(resources);
		await expect(loadPackageDetailsRequest({ name: "pkg/name", get })).resolves.toEqual(pkg);

		expect(calls).toEqual([
			"/api/packages/jobs",
			"/api/runtime/resources?workspaceId=workspace%2Fone",
			"/api/packages/pkg%2Fname",
		]);
	});

	it("posts package install, remove, update, and enable payloads", async () => {
		const calls: Array<{ path: string; init?: RequestInit }> = [];
		const result = createPackageActionResult("install");
		const post = async (path: string, init?: RequestInit) => {
			calls.push({ path, init });
			return { result };
		};

		await expect(
			installPackageRequest({ source: "npm:@pi/test", scope: "project", workspaceId: "workspace-1", post }),
		).resolves.toEqual({ result });
		await removePackageRequest({ source: "npm:@pi/test", scope: "project", workspaceId: "workspace-1", post });
		await updatePackageRequest({ source: "npm:@pi/test", scope: "global", workspaceId: "", post });
		await setPackageEnabledRequest({
			source: "npm:@pi/test",
			enabled: true,
			scope: "project",
			workspaceId: "workspace-1",
			post: async (path, init) => {
				calls.push({ path, init });
				return { packages: [createInstalledPackage()], result };
			},
		});

		expect(calls).toEqual([
			mutationCall("/api/packages/install", {
				source: "npm:@pi/test",
				scope: "project",
				workspaceId: "workspace-1",
				trustAccepted: true,
			}),
			mutationCall("/api/packages/remove", {
				source: "npm:@pi/test",
				scope: "project",
				workspaceId: "workspace-1",
				trustAccepted: true,
			}),
			mutationCall("/api/packages/update", {
				source: "npm:@pi/test",
				scope: "global",
				workspaceId: "",
				trustAccepted: true,
			}),
			mutationCall("/api/packages/enable", {
				source: "npm:@pi/test",
				scope: "project",
				workspaceId: "workspace-1",
				trustAccepted: true,
			}),
		]);
	});

	it("posts job cancel and package reload requests", async () => {
		const calls: Array<{ path: string; init?: RequestInit }> = [];
		const job = createPackageJob("job/one");

		await expect(
			cancelPackageJobRequest({
				jobId: "job/one",
				post: async (path, init) => {
					calls.push({ path, init });
					return { job };
				},
			}),
		).resolves.toEqual(job);
		await reloadPackageResourcesRequest({
			workspaceId: "workspace-1",
			sessionId: "session-1",
			post: async (path, init) => {
				calls.push({ path, init });
				return { action: "reload", events: ["loaded"] };
			},
		});

		expect(calls).toEqual([
			{ path: "/api/packages/jobs/job%2Fone/cancel", init: { method: "POST" } },
			mutationCall("/api/packages/reload", { workspaceId: "workspace-1", sessionId: "session-1" }),
		]);
	});
});

function mutationCall(path: string, body: unknown): { path: string; init: RequestInit } {
	return { path, init: { method: "POST", body: JSON.stringify(body) } };
}

function createCatalogResponse(): PackageCatalogResponse {
	return {
		packages: [createPackage("npm:@pi/test")],
		catalog: { source: "live", cached: false, stale: false },
	};
}

function createPackage(name: string): PackageSummary {
	return {
		name,
		description: "Test package",
		types: ["skill"],
		installCommand: `pi install ${name}`,
		risk: "low",
		riskReason: "skill resource",
	};
}

function createInstalledPackage(): InstalledPackage {
	return {
		source: "npm:@pi/test",
		scope: "project",
		resources: { skills: ["skill.md"] },
		enabled: true,
	};
}

function createPackageJob(id: string): PackageJob {
	return {
		id,
		action: "install",
		source: "npm:@pi/test",
		scope: "project",
		status: "completed",
		events: ["done"],
		createdAt: "2026-05-31T00:00:00.000Z",
		updatedAt: "2026-05-31T00:00:00.000Z",
	};
}

function createPackageActionResult(action: PackageActionResult["action"]): PackageActionResult {
	return { action, source: "npm:@pi/test", scope: "project", events: ["done"] };
}
