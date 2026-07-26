import type { PackageActionResult, PackageJob } from "../shared/types.js";
import type { PackageActionEnvelope } from "./package-api-client.js";
import { getPackageJobCompletionError, getPackageResourceRefreshReason } from "./package-job-outcome.js";

export interface PackageOperationTrackingResult {
	action?: Partial<PackageActionResult>;
	completionError?: string;
	jobs: PackageJob[];
	refreshReason: string;
	shouldReloadInstalledPackages: boolean;
	shouldReloadPackageJobs: boolean;
	shouldReloadRuntimeResources: boolean;
}

export async function trackPackageOperationRequest(options: {
	envelope: PackageActionEnvelope;
	pollJob: (jobId: string) => Promise<PackageJob | undefined>;
}): Promise<PackageOperationTrackingResult> {
	if (!options.envelope.job) {
		return {
			action: options.envelope.result ?? options.envelope,
			jobs: [],
			refreshReason: "",
			shouldReloadInstalledPackages: true,
			shouldReloadPackageJobs: true,
			shouldReloadRuntimeResources: true,
		};
	}
	const finalJob = await options.pollJob(options.envelope.job.id);
	const refreshReason = getPackageResourceRefreshReason(finalJob, options.envelope.job.id) || "";
	return {
		completionError: getPackageJobCompletionError(finalJob, options.envelope.job.id),
		jobs: finalJob ? [options.envelope.job, finalJob] : [options.envelope.job],
		refreshReason,
		shouldReloadInstalledPackages: !refreshReason,
		shouldReloadPackageJobs: true,
		shouldReloadRuntimeResources: !refreshReason,
	};
}
