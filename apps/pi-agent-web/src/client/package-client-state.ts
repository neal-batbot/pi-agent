import type { PackageActionResult, PackageJob, PackageSummary, WorkbenchEvent } from "../shared/types.js";
import { resourceDisplayName } from "./resource-display.js";

export function getPackageInstallSource(pkg: Pick<PackageSummary, "installCommand">): string {
	return pkg.installCommand.replace(/^pi install\s+/, "").trim();
}

export function getPackageInstallTrustText(pkg: Pick<PackageSummary, "name" | "risk">, source: string): string {
	if (pkg.risk === "privileged") {
		return `${pkg.name} includes extension code and can affect the Pi runtime. Install ${source}?`;
	}
	return `Install ${source}?`;
}

export function createPackageJobWorkbenchEvent(job: PackageJob): WorkbenchEvent {
	const detail = job.events.length > 0 ? job.events.join(" | ") : `job ${job.status}`;
	return {
		id: job.id,
		type: "package",
		title: `${job.action} ${resourceDisplayName(job.source || "runtime resources")}`,
		detail: job.error ? `${detail} | ${job.error}` : detail,
		createdAt: job.updatedAt,
	};
}

export function createPackageActionWorkbenchEvent(
	result: Partial<PackageActionResult>,
	id: string,
	createdAt: string,
): WorkbenchEvent {
	const action = result.action || "update";
	const source = result.source || "runtime resources";
	const detail = result.events?.length ? result.events.join(" | ") : `${action} completed`;
	return {
		id,
		type: "package",
		title: `${action} ${resourceDisplayName(source)}`,
		detail,
		createdAt,
	};
}

export function recordPackageJobState(options: {
	events: readonly WorkbenchEvent[];
	job: PackageJob;
	jobs: readonly PackageJob[];
}): { events: WorkbenchEvent[]; jobs: PackageJob[] } {
	const event = createPackageJobWorkbenchEvent(options.job);
	return {
		events: [event, ...options.events.filter((existingEvent) => existingEvent.id !== options.job.id)].slice(0, 80),
		jobs: [options.job, ...options.jobs.filter((existingJob) => existingJob.id !== options.job.id)].slice(0, 50),
	};
}

export function recordPackageActionState(options: {
	createdAt: string;
	events: readonly WorkbenchEvent[];
	result: Partial<PackageActionResult>;
}): WorkbenchEvent[] {
	return [
		createPackageActionWorkbenchEvent(
			options.result,
			`package-${Date.parse(options.createdAt) || Date.now()}-${options.events.length}`,
			options.createdAt,
		),
		...options.events,
	].slice(0, 80);
}
