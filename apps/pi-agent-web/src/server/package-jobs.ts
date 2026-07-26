import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { PackageJob, PackageJobAction, PackageJobStatus, PackageScope } from "../shared/types.js";

interface CreatePackageJobInput {
	action: PackageJobAction;
	source?: string;
	scope?: PackageScope;
	workspaceId?: string;
}

interface PackageJobsFile {
	jobs?: PackageJob[];
}

interface PackageJobStoreOptions {
	staleTimeoutMs?: number;
}

const DEFAULT_STALE_TIMEOUT_MS = 30 * 60 * 1000;

export class PackageJobStore {
	private readonly jobs = new Map<string, PackageJob>();
	private loaded = false;
	private readonly staleTimeoutMs: number;

	constructor(
		private readonly now: () => string = () => new Date().toISOString(),
		private readonly filePath?: string,
		options: PackageJobStoreOptions = {},
	) {
		this.staleTimeoutMs = options.staleTimeoutMs ?? DEFAULT_STALE_TIMEOUT_MS;
	}

	async create(input: CreatePackageJobInput): Promise<PackageJob> {
		await this.load();
		const createdAt = this.now();
		const job: PackageJob = {
			id: `package-job-${createdAt}-${Math.random().toString(36).slice(2)}`,
			action: input.action,
			source: input.source,
			scope: input.scope,
			workspaceId: input.workspaceId,
			status: "queued",
			events: [],
			createdAt,
			updatedAt: createdAt,
		};
		this.jobs.set(job.id, job);
		await this.save();
		return { ...job, events: [...job.events] };
	}

	async get(id: string): Promise<PackageJob | undefined> {
		await this.load();
		await this.failStaleJobs();
		const job = this.jobs.get(id);
		return job && { ...job, events: [...job.events] };
	}

	async list(limit = 50): Promise<PackageJob[]> {
		await this.load();
		await this.failStaleJobs();
		return [...this.jobs.values()]
			.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
			.slice(0, limit)
			.map((job) => ({ ...job, events: [...job.events] }));
	}

	async start(id: string): Promise<PackageJob | undefined> {
		return this.setStatus(id, "running");
	}

	async appendEvent(id: string, event: string): Promise<PackageJob | undefined> {
		await this.load();
		const job = this.jobs.get(id);
		if (!job) return undefined;
		if (isTerminalStatus(job.status)) return { ...job, events: [...job.events] };
		job.events.push(event);
		job.updatedAt = this.now();
		await this.save();
		return { ...job, events: [...job.events] };
	}

	async complete(id: string, events: string[] = []): Promise<PackageJob | undefined> {
		await this.load();
		const job = this.jobs.get(id);
		if (!job) return undefined;
		if (isTerminalStatus(job.status)) return { ...job, events: [...job.events] };
		job.events.push(...events);
		job.status = "completed";
		job.updatedAt = this.now();
		await this.save();
		return { ...job, events: [...job.events] };
	}

	async fail(id: string, error: string, events: string[] = []): Promise<PackageJob | undefined> {
		await this.load();
		const job = this.jobs.get(id);
		if (!job) return undefined;
		if (isTerminalStatus(job.status)) return { ...job, events: [...job.events] };
		job.events.push(...events, `error:${error}`);
		job.status = "failed";
		job.error = error;
		job.updatedAt = this.now();
		await this.save();
		return { ...job, events: [...job.events] };
	}

	async cancel(id: string): Promise<PackageJob | undefined> {
		await this.load();
		const job = this.jobs.get(id);
		if (!job) return undefined;
		if (isTerminalStatus(job.status)) return { ...job, events: [...job.events] };
		const event = "cancelled:Package job cancelled";
		job.events.push(event);
		job.status = "cancelled";
		job.updatedAt = this.now();
		await this.save();
		return { ...job, events: [...job.events] };
	}

	private async setStatus(id: string, status: PackageJobStatus): Promise<PackageJob | undefined> {
		await this.load();
		const job = this.jobs.get(id);
		if (!job) return undefined;
		if (isTerminalStatus(job.status)) return { ...job, events: [...job.events] };
		job.status = status;
		job.updatedAt = this.now();
		await this.save();
		return { ...job, events: [...job.events] };
	}

	private async load(): Promise<void> {
		if (!this.filePath || this.loaded) return;
		try {
			const parsed = JSON.parse(await readFile(this.filePath, "utf8")) as unknown;
			if (!isRecord(parsed) || !Array.isArray(parsed.jobs)) {
				this.loaded = true;
				return;
			}
			let changed = false;
			for (const job of parsed.jobs) {
				if (!isPackageJob(job)) continue;
				const restored = restoreInterruptedJob({ ...job, events: [...job.events] }, this.now);
				if (restored.status !== job.status || restored.error !== job.error) changed = true;
				this.jobs.set(restored.id, restored);
			}
			this.loaded = true;
			if (changed) await this.save();
		} catch (error) {
			if (isNodeError(error) && error.code === "ENOENT") {
				this.loaded = true;
				return;
			}
			throw error;
		}
	}

	private async save(): Promise<void> {
		if (!this.filePath) return;
		const file: PackageJobsFile = { jobs: [...this.jobs.values()] };
		await mkdir(dirname(this.filePath), { recursive: true });
		await writeFile(this.filePath, `${JSON.stringify(file, null, "\t")}\n`, "utf8");
	}

	private async failStaleJobs(): Promise<void> {
		const nowMs = Date.parse(this.now());
		if (!Number.isFinite(nowMs)) return;
		let changed = false;
		for (const job of this.jobs.values()) {
			if (isTerminalStatus(job.status)) continue;
			const updatedAtMs = Date.parse(job.updatedAt);
			if (!Number.isFinite(updatedAtMs) || nowMs - updatedAtMs < this.staleTimeoutMs) continue;
			const error = "Package job timed out";
			job.events.push(`error:${error}`);
			job.status = "failed";
			job.error = error;
			job.updatedAt = new Date(nowMs).toISOString();
			changed = true;
		}
		if (changed) await this.save();
	}
}

function restoreInterruptedJob(job: PackageJob, now: () => string): PackageJob {
	if (job.status !== "queued" && job.status !== "running") return job;
	const error = "Package job was interrupted by server restart";
	return {
		...job,
		status: "failed",
		error,
		events: [...job.events, `error:${error}`],
		updatedAt: now(),
	};
}

function isPackageJob(value: unknown): value is PackageJob {
	if (!isRecord(value)) return false;
	return (
		typeof value.id === "string" &&
		isPackageJobAction(value.action) &&
		(value.source === undefined || typeof value.source === "string") &&
		(value.scope === undefined || value.scope === "project" || value.scope === "global") &&
		(value.workspaceId === undefined || typeof value.workspaceId === "string") &&
		isPackageJobStatus(value.status) &&
		Array.isArray(value.events) &&
		value.events.every((event) => typeof event === "string") &&
		typeof value.createdAt === "string" &&
		typeof value.updatedAt === "string" &&
		(value.error === undefined || typeof value.error === "string")
	);
}

function isPackageJobAction(value: unknown): value is PackageJobAction {
	return value === "install" || value === "remove" || value === "update";
}

function isPackageJobStatus(value: unknown): value is PackageJobStatus {
	return (
		value === "queued" || value === "running" || value === "completed" || value === "failed" || value === "cancelled"
	);
}

function isTerminalStatus(status: PackageJobStatus): boolean {
	return status === "completed" || status === "failed" || status === "cancelled";
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function isNodeError(error: unknown): error is Error & { code: string } {
	return error instanceof Error && "code" in error && typeof error.code === "string";
}
