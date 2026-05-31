import { describe, expect, it } from "vitest";
import type { PackageActionEnvelope } from "../src/client/package-api-client.js";
import { trackPackageOperationRequest } from "../src/client/package-operation-client.js";
import type { PackageJob } from "../src/shared/types.js";

describe("package operation client", () => {
	it("tracks immediate package action envelopes as reloadable completed operations", async () => {
		const envelope: PackageActionEnvelope = {
			result: { action: "reload", source: "runtime resources", events: ["runtime:reload"] },
		};

		await expect(
			trackPackageOperationRequest({
				envelope,
				pollJob: async () => undefined,
			}),
		).resolves.toEqual({
			action: envelope.result,
			jobs: [],
			refreshReason: "",
			shouldReloadInstalledPackages: true,
			shouldReloadPackageJobs: true,
			shouldReloadRuntimeResources: true,
		});
	});

	it("tracks completed package jobs and allows installed/runtime resource refresh", async () => {
		const queued = createJob({ status: "queued", updatedAt: "2026-06-01T00:00:00.000Z" });
		const completed = createJob({ status: "completed", updatedAt: "2026-06-01T00:00:01.000Z" });

		await expect(
			trackPackageOperationRequest({
				envelope: { job: queued },
				pollJob: async () => completed,
			}),
		).resolves.toEqual({
			completionError: undefined,
			jobs: [queued, completed],
			refreshReason: "",
			shouldReloadInstalledPackages: true,
			shouldReloadPackageJobs: true,
			shouldReloadRuntimeResources: true,
		});
	});

	it("marks cancelled package jobs stale and surfaces completion errors", async () => {
		const queued = createJob({ status: "queued" });
		const cancelled = createJob({ status: "cancelled", updatedAt: "2026-06-01T00:00:02.000Z" });

		await expect(
			trackPackageOperationRequest({
				envelope: { job: queued },
				pollJob: async () => cancelled,
			}),
		).resolves.toEqual({
			completionError: "Package job job-1 was cancelled.",
			jobs: [queued, cancelled],
			refreshReason:
				"Package job job-1 was cancelled. Reload package resources before trusting installed package state.",
			shouldReloadInstalledPackages: false,
			shouldReloadPackageJobs: true,
			shouldReloadRuntimeResources: false,
		});
	});

	it("marks unresolved package jobs stale when polling times out", async () => {
		const queued = createJob({ status: "queued" });

		await expect(
			trackPackageOperationRequest({
				envelope: { job: queued },
				pollJob: async () => undefined,
			}),
		).resolves.toEqual({
			completionError: "Package job job-1 did not finish before the browser stopped waiting.",
			jobs: [queued],
			refreshReason: "Package job job-1 is still unresolved. Reload package resources before trusting this view.",
			shouldReloadInstalledPackages: false,
			shouldReloadPackageJobs: true,
			shouldReloadRuntimeResources: false,
		});
	});
});

function createJob(overrides: Partial<PackageJob>): PackageJob {
	return {
		id: "job-1",
		action: "install",
		source: "npm:demo",
		scope: "project",
		status: "queued",
		events: [],
		createdAt: "2026-06-01T00:00:00.000Z",
		updatedAt: "2026-06-01T00:00:00.000Z",
		...overrides,
	};
}
