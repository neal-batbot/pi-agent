import type { PackageJob } from "../shared/types.js";

export function getPackageJobCompletionError(job: PackageJob | undefined, jobId: string): string | undefined {
	if (!job) return `Package job ${jobId} did not finish before the browser stopped waiting.`;
	if (job.status === "cancelled") return `Package job ${jobId} was cancelled.`;
	if (job.status !== "failed") return undefined;
	return job.error || lastErrorEvent(job.events) || "Package job failed.";
}

export function getPackageResourceRefreshReason(job: PackageJob | undefined, jobId: string): string | undefined {
	if (!job) return `Package job ${jobId} is still unresolved. Reload package resources before trusting this view.`;
	if (job.status === "cancelled") {
		return `Package job ${jobId} was cancelled. Reload package resources before trusting installed package state.`;
	}
	if (job.status === "failed") {
		return `Package job ${jobId} failed. Reload package resources before trusting installed package state.`;
	}
	return undefined;
}

function lastErrorEvent(events: string[]): string | undefined {
	for (let index = events.length - 1; index >= 0; index -= 1) {
		const event = events[index];
		if (event?.startsWith("error:")) return event.slice("error:".length);
	}
	return undefined;
}
