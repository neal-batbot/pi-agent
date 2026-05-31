import type { PackageActionResult, PackageJob } from "../shared/types.js";
import type { PackageJobStore } from "./package-jobs.js";
import type { PackageActionProcessInput } from "./package-process-runner.js";
import type { WorkbenchEventStore } from "./workbench-event-store.js";
import { createPackageWorkbenchEvent } from "./workbench-events.js";

type PackageActionRunner = (input: PackageActionProcessInput, signal: AbortSignal) => Promise<PackageActionResult>;

type EnqueuePackageActionJobOptions = (
	| { action: "install"; source: string }
	| { action: "remove"; source: string }
	| { action: "update"; source: string | undefined }
) & {
	packageActionRunner: PackageActionRunner;
	packageJobStore: PackageJobStore;
	scope: PackageActionProcessInput["scope"];
	workspaceId: string | undefined;
	workspacePath: string | undefined;
	workbenchEventStore: WorkbenchEventStore;
};

export class PackageJobAbortRegistry {
	private readonly controllers = new Map<string, AbortController>();

	create(jobId: string): AbortController {
		const controller = new AbortController();
		this.controllers.set(jobId, controller);
		return controller;
	}

	abort(jobId: string): boolean {
		const controller = this.controllers.get(jobId);
		if (!controller) return false;
		controller.abort();
		return true;
	}

	finish(jobId: string, controller: AbortController): void {
		if (this.controllers.get(jobId) === controller) {
			this.controllers.delete(jobId);
		}
	}
}

export const packageJobAbortRegistry = new PackageJobAbortRegistry();

export async function cancelPackageJob(
	packageJobStore: PackageJobStore,
	workbenchEventStore: WorkbenchEventStore,
	jobId: string,
	abortRegistry: PackageJobAbortRegistry = packageJobAbortRegistry,
): Promise<PackageJob | undefined> {
	const existingJob = await packageJobStore.get(jobId);
	const job = await packageJobStore.cancel(jobId);
	if (!job) return undefined;
	if (job.status === "cancelled" && existingJob && !isTerminalPackageJobStatus(existingJob.status)) {
		abortRegistry.abort(job.id);
		await workbenchEventStore.append(
			createPackageWorkbenchEvent(
				{
					action: "cancel",
					source: job.source,
					scope: job.scope,
					events: [`package:cancel:${job.id}`],
				},
				job.workspaceId,
			),
		);
	}
	return job;
}

export async function runPackageJob(
	packageJobStore: PackageJobStore,
	workbenchEventStore: WorkbenchEventStore,
	job: PackageJob,
	workspaceId: string | undefined,
	run: (signal: AbortSignal) => Promise<PackageActionResult>,
	abortRegistry: PackageJobAbortRegistry = packageJobAbortRegistry,
): Promise<void> {
	const started = await packageJobStore.start(job.id);
	if (started?.status !== "running") return;
	const controller = abortRegistry.create(job.id);
	try {
		const result = await runAbortablePackageJob(controller.signal, run);
		const completed = await packageJobStore.complete(job.id, result.events);
		if (completed?.status === "completed") {
			await workbenchEventStore.append(createPackageWorkbenchEvent(result, workspaceId));
		}
	} catch (error) {
		if (error instanceof PackageJobCancelledError) return;
		const message = error instanceof Error ? error.message : String(error);
		const failed = await packageJobStore.fail(job.id, message);
		if (failed?.status === "failed") {
			await workbenchEventStore.append(
				createPackageWorkbenchEvent(
					{ action: job.action, source: job.source, scope: job.scope, events: [`error:${message}`] },
					workspaceId,
				),
			);
		}
	} finally {
		abortRegistry.finish(job.id, controller);
	}
}

export async function enqueuePackageActionJob(options: EnqueuePackageActionJobOptions): Promise<PackageJob> {
	const job = await options.packageJobStore.create({
		action: options.action,
		source: options.source,
		scope: options.scope,
		workspaceId: options.workspaceId,
	});
	void runPackageJob(options.packageJobStore, options.workbenchEventStore, job, options.workspaceId, (signal) =>
		options.packageActionRunner(createPackageActionProcessInput(options), signal),
	);
	return job;
}

function createPackageActionProcessInput(options: EnqueuePackageActionJobOptions): PackageActionProcessInput {
	if (options.action === "install") {
		return {
			action: "install",
			source: options.source,
			scope: options.scope,
			workspacePath: options.workspacePath,
		};
	}
	if (options.action === "remove") {
		return {
			action: "remove",
			source: options.source,
			scope: options.scope,
			workspacePath: options.workspacePath,
		};
	}
	return {
		action: "update",
		source: options.source,
		scope: options.scope,
		workspacePath: options.workspacePath,
	};
}

function isTerminalPackageJobStatus(status: PackageJob["status"]): boolean {
	return status === "completed" || status === "failed" || status === "cancelled";
}

async function runAbortablePackageJob(
	signal: AbortSignal,
	run: (signal: AbortSignal) => Promise<PackageActionResult>,
): Promise<PackageActionResult> {
	if (signal.aborted) throw new PackageJobCancelledError();
	const operation = run(signal);
	operation.catch(() => undefined);
	return Promise.race([operation, waitForPackageJobAbort(signal)]);
}

function waitForPackageJobAbort(signal: AbortSignal): Promise<never> {
	return new Promise((_, reject) => {
		if (signal.aborted) {
			reject(new PackageJobCancelledError());
			return;
		}
		signal.addEventListener("abort", () => reject(new PackageJobCancelledError()), { once: true });
	});
}

class PackageJobCancelledError extends Error {
	constructor() {
		super("Package job cancelled");
		this.name = "PackageJobCancelledError";
	}
}
