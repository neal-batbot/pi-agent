import { describe, expect, it } from "vitest";
import {
	createPackageActionWorkbenchEvent,
	createPackageJobWorkbenchEvent,
	getPackageInstallSource,
	getPackageInstallTrustText,
	recordPackageActionState,
	recordPackageJobState,
} from "../src/client/package-client-state.js";
import type { PackageJob, PackageSummary, WorkbenchEvent } from "../src/shared/types.js";

describe("package client state", () => {
	it("derives package install sources from Pi install commands", () => {
		expect(getPackageInstallSource(createPackage({ installCommand: "pi install npm:pi-subagents" }))).toBe(
			"npm:pi-subagents",
		);
		expect(getPackageInstallSource(createPackage({ installCommand: "npm:already-normalized" }))).toBe(
			"npm:already-normalized",
		);
	});

	it("builds explicit trust text for privileged extension packages", () => {
		expect(
			getPackageInstallTrustText(createPackage({ risk: "privileged", name: "pi-subagents" }), "npm:pi-subagents"),
		).toBe("pi-subagents includes extension code and can affect the Pi runtime. Install npm:pi-subagents?");
		expect(getPackageInstallTrustText(createPackage({ risk: "caution", name: "pi-skill" }), "npm:pi-skill")).toBe(
			"Install npm:pi-skill?",
		);
	});

	it("creates Workbench events for package jobs", () => {
		expect(
			createPackageJobWorkbenchEvent(
				createJob({
					status: "failed",
					events: ["package:install:npm:demo"],
					error: "Permission denied",
				}),
			),
		).toEqual({
			id: "job-1",
			type: "package",
			title: "install npm:demo",
			detail: "package:install:npm:demo | Permission denied",
			createdAt: "2026-05-31T00:00:01.000Z",
		});
	});

	it("creates Workbench events for package actions", () => {
		expect(
			createPackageActionWorkbenchEvent(
				{
					action: "reload",
					events: ["runtime:reload:session-1"],
				},
				"package-event-1",
				"2026-05-31T00:00:02.000Z",
			),
		).toEqual({
			id: "package-event-1",
			type: "package",
			title: "reload runtime resources",
			detail: "runtime:reload:session-1",
			createdAt: "2026-05-31T00:00:02.000Z",
		});
	});

	it("upserts package jobs into package jobs and workbench activity", () => {
		const previousJob = createJob({ id: "job-1", status: "queued", updatedAt: "2026-05-31T00:00:00.000Z" });
		const nextJob = createJob({ id: "job-1", status: "completed", updatedAt: "2026-05-31T00:00:03.000Z" });
		const otherJob = createJob({ id: "job-2", source: "npm:other" });
		const previousEvent = createWorkbenchEvent("job-1", "old job");
		const otherEvent = createWorkbenchEvent("other-event", "other");

		expect(
			recordPackageJobState({
				events: [previousEvent, otherEvent],
				job: nextJob,
				jobs: [previousJob, otherJob],
			}),
		).toEqual({
			events: [
				expect.objectContaining({ id: "job-1", title: "install npm:demo", createdAt: "2026-05-31T00:00:03.000Z" }),
				otherEvent,
			],
			jobs: [nextJob, otherJob],
		});
	});

	it("prepends package action events with stable deterministic ids", () => {
		const existing = createWorkbenchEvent("existing", "existing");

		expect(
			recordPackageActionState({
				createdAt: "2026-05-31T00:00:04.000Z",
				events: [existing],
				result: { action: "enable", source: "npm:demo", events: ["package:enable:npm:demo"] },
			}),
		).toEqual([
			{
				id: `package-${Date.parse("2026-05-31T00:00:04.000Z")}-1`,
				type: "package",
				title: "enable npm:demo",
				detail: "package:enable:npm:demo",
				createdAt: "2026-05-31T00:00:04.000Z",
			},
			existing,
		]);
	});
});

function createPackage(overrides: Partial<PackageSummary>): PackageSummary {
	return {
		name: "pi-demo",
		description: "Demo package",
		types: ["package"],
		installCommand: "pi install npm:pi-demo",
		risk: "low",
		riskReason: "No privileged extension resources were detected.",
		...overrides,
	};
}

function createJob(overrides: Partial<PackageJob>): PackageJob {
	return {
		id: "job-1",
		action: "install",
		source: "npm:demo",
		scope: "project",
		status: "queued",
		events: [],
		createdAt: "2026-05-31T00:00:00.000Z",
		updatedAt: "2026-05-31T00:00:01.000Z",
		...overrides,
	};
}

function createWorkbenchEvent(id: string, title: string): WorkbenchEvent {
	return {
		id,
		type: "package",
		title,
		detail: title,
		createdAt: "2026-05-31T00:00:00.000Z",
	};
}
