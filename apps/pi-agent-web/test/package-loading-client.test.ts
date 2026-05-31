import { describe, expect, it } from "vitest";
import {
	EMPTY_RUNTIME_RESOURCES,
	loadInstalledPackagesForPanel,
	loadPackageCatalogForPanel,
	loadPackageDetailsForPanel,
	loadPackageJobsForPanel,
	loadRuntimeResourcesForPanel,
} from "../src/client/package-loading-client.js";
import type { InstalledPackage, PackageCatalogResponse, PackageJob, PackageSummary } from "../src/shared/types.js";

describe("package loading client", () => {
	it("loads package catalog rows and caps large catalog pages for the panel", async () => {
		const response: PackageCatalogResponse = {
			packages: Array.from({ length: 60 }, (_, index) => createPackage(`npm:pkg-${index}`)),
			catalog: { source: "live", cached: false, stale: false, totalCount: 60 },
		};

		await expect(
			loadPackageCatalogForPanel({
				query: "skill",
				type: "skill",
				page: 2,
				get: async () => response,
			}),
		).resolves.toEqual({
			status: "completed",
			value: { packages: response.packages.slice(0, 50), catalog: response.catalog },
		});
	});

	it("normalizes installed package and job load failures with audit titles", async () => {
		await expect(
			loadInstalledPackagesForPanel({
				scope: "project",
				workspaceId: "workspace-1",
				get: async () => {
					throw new Error("settings unreadable");
				},
			}),
		).resolves.toEqual({
			status: "failed",
			message: "Installed packages unavailable: settings unreadable",
			auditTitle: "Installed packages unavailable",
		});

		await expect(
			loadPackageJobsForPanel({
				get: async () => {
					throw new Error("jobs unavailable");
				},
			}),
		).resolves.toEqual({
			status: "failed",
			message: "Package jobs unavailable: jobs unavailable",
			auditTitle: "Package jobs unavailable",
		});
	});

	it("loads runtime resources only when a workspace is selected", async () => {
		const calls: string[] = [];

		await expect(
			loadRuntimeResourcesForPanel({
				workspaceId: "",
				get: async (path) => {
					calls.push(path);
					return {};
				},
			}),
		).resolves.toEqual({ status: "completed", value: EMPTY_RUNTIME_RESOURCES });

		expect(calls).toEqual([]);
	});

	it("loads successful installed packages, jobs, runtime resources, and details", async () => {
		const installed: InstalledPackage[] = [
			{ source: "npm:demo", scope: "project", resources: { skills: ["skill.md"] }, enabled: true },
		];
		const job: PackageJob = {
			id: "job-1",
			action: "install",
			source: "npm:demo",
			scope: "project",
			status: "completed",
			events: ["done"],
			createdAt: "2026-06-01T00:00:00.000Z",
			updatedAt: "2026-06-01T00:00:00.000Z",
		};
		const pkg = createPackage("npm:demo");

		await expect(
			loadInstalledPackagesForPanel({
				scope: "project",
				workspaceId: "workspace-1",
				get: async () => ({ packages: installed }),
			}),
		).resolves.toEqual({ status: "completed", value: installed });
		await expect(loadPackageJobsForPanel({ get: async () => ({ jobs: [job] }) })).resolves.toEqual({
			status: "completed",
			value: [job],
		});
		await expect(
			loadRuntimeResourcesForPanel({
				workspaceId: "workspace-1",
				get: async () => ({ resources: EMPTY_RUNTIME_RESOURCES }),
			}),
		).resolves.toEqual({ status: "completed", value: EMPTY_RUNTIME_RESOURCES });
		await expect(loadPackageDetailsForPanel({ name: "demo", get: async () => ({ package: pkg }) })).resolves.toEqual({
			status: "completed",
			value: pkg,
		});
	});
});

function createPackage(name: string): PackageSummary {
	return {
		name,
		description: "Demo package",
		types: ["skill"],
		installCommand: `pi install ${name}`,
		risk: "low",
		riskReason: "No privileged extension resources were detected.",
	};
}
