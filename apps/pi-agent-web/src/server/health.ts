import type { ModelSummary } from "../shared/types.js";
import type { PackageJobStore } from "./package-jobs.js";

export interface HealthRuntime {
	getRuntimeCount(): number;
}

export interface HealthResponse {
	service: "pi-agent-web";
	status: "ok" | "degraded";
	timestamp: string;
	issues: string[];
	models: {
		total: number;
		configured: number;
	};
	sessiond: {
		activeRuntimes: number;
	};
	packages: {
		jobs: number;
	};
}

export async function createHealthResponse(options: {
	models: ModelSummary[];
	now?: () => string;
	packageJobStore: PackageJobStore;
	runtime: HealthRuntime;
}): Promise<HealthResponse> {
	const jobs = await options.packageJobStore.list();
	const configuredModelCount = options.models.filter((model) => model.configured).length;
	const issueChecks = [
		configuredModelCount === 0 ? "No configured models are available for new sessions." : undefined,
		jobs.some((job) => job.status === "failed") ? "One or more package jobs have failed." : undefined,
	];
	const issues = issueChecks.filter((issue): issue is string => Boolean(issue));
	return {
		service: "pi-agent-web",
		status: issues.length === 0 ? "ok" : "degraded",
		timestamp: options.now?.() ?? new Date().toISOString(),
		issues,
		models: {
			total: options.models.length,
			configured: configuredModelCount,
		},
		sessiond: {
			activeRuntimes: options.runtime.getRuntimeCount(),
		},
		packages: {
			jobs: jobs.length,
		},
	};
}
