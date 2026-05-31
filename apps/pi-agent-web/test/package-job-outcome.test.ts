import { describe, expect, it } from "vitest";
import { getPackageJobCompletionError, getPackageResourceRefreshReason } from "../src/client/package-job-outcome.js";
import type { PackageJob } from "../src/shared/types.js";

describe("getPackageJobCompletionError", () => {
	it("returns undefined for completed package jobs", () => {
		expect(getPackageJobCompletionError(createJob({ status: "completed" }), "job-1")).toBeUndefined();
	});

	it("uses the package job error for failed jobs", () => {
		expect(getPackageJobCompletionError(createJob({ status: "failed", error: "Install failed" }), "job-1")).toBe(
			"Install failed",
		);
	});

	it("surfaces cancelled package jobs", () => {
		expect(getPackageJobCompletionError(createJob({ status: "cancelled" }), "job-1")).toBe(
			"Package job job-1 was cancelled.",
		);
	});

	it("falls back to error events for failed jobs", () => {
		expect(
			getPackageJobCompletionError(
				createJob({ status: "failed", events: ["package:install:npm:demo", "error:Permission denied"] }),
				"job-1",
			),
		).toBe("Permission denied");
	});

	it("surfaces a timeout when the browser stops waiting before completion", () => {
		expect(getPackageJobCompletionError(undefined, "job-1")).toBe(
			"Package job job-1 did not finish before the browser stopped waiting.",
		);
	});

	it("does not require resource refresh after completed package jobs", () => {
		expect(getPackageResourceRefreshReason(createJob({ status: "completed" }), "job-1")).toBeUndefined();
	});

	it("requires resource refresh after cancelled package jobs", () => {
		expect(getPackageResourceRefreshReason(createJob({ status: "cancelled" }), "job-1")).toBe(
			"Package job job-1 was cancelled. Reload package resources before trusting installed package state.",
		);
	});

	it("requires resource refresh after failed or unresolved package jobs", () => {
		expect(getPackageResourceRefreshReason(createJob({ status: "failed" }), "job-1")).toBe(
			"Package job job-1 failed. Reload package resources before trusting installed package state.",
		);
		expect(getPackageResourceRefreshReason(undefined, "job-1")).toBe(
			"Package job job-1 is still unresolved. Reload package resources before trusting this view.",
		);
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
		createdAt: "2026-05-31T00:00:00.000Z",
		updatedAt: "2026-05-31T00:00:00.000Z",
		...overrides,
	};
}
