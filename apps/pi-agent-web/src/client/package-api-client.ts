import type {
	InstalledPackage,
	PackageActionResult,
	PackageCatalogResponse,
	PackageJob,
	PackageScope,
	PackageSummary,
	PackageType,
	RuntimeResourcesResponse,
} from "../shared/types.js";
import { api } from "./api.js";

export type PackageApiRequest = (path: string, init?: RequestInit) => Promise<unknown>;

export interface PackageActionEnvelope extends Partial<PackageActionResult> {
	result?: PackageActionResult;
	job?: PackageJob;
}

export async function loadPackageCatalogRequest(options: {
	get?: PackageApiRequest;
	page: number;
	query: string;
	type: PackageType | "all";
}): Promise<PackageCatalogResponse> {
	const get = options.get || ((path: string, init?: RequestInit) => api<unknown>(path, init));
	const params = new URLSearchParams();
	if (options.query.trim()) params.set("query", options.query.trim());
	if (options.type !== "all") params.set("type", options.type);
	if (options.page > 1) params.set("page", String(options.page));
	return (await get(`/api/packages/catalog?${params.toString()}`)) as PackageCatalogResponse;
}

export async function loadInstalledPackagesRequest(options: {
	get?: PackageApiRequest;
	scope: PackageScope;
	workspaceId: string;
}): Promise<InstalledPackage[]> {
	const get = options.get || ((path: string, init?: RequestInit) => api<unknown>(path, init));
	const params = new URLSearchParams({ scope: options.scope });
	if (options.workspaceId) params.set("workspaceId", options.workspaceId);
	const response = (await get(`/api/packages/installed?${params.toString()}`)) as { packages: InstalledPackage[] };
	return response.packages;
}

export async function loadPackageJobsRequest(options: { get?: PackageApiRequest } = {}): Promise<PackageJob[]> {
	const get = options.get || ((path: string, init?: RequestInit) => api<unknown>(path, init));
	const response = (await get("/api/packages/jobs")) as { jobs: PackageJob[] };
	return response.jobs;
}

export async function loadRuntimeResourcesRequest(options: {
	get?: PackageApiRequest;
	workspaceId: string;
}): Promise<RuntimeResourcesResponse> {
	const get = options.get || ((path: string, init?: RequestInit) => api<unknown>(path, init));
	const params = new URLSearchParams({ workspaceId: options.workspaceId });
	const response = (await get(`/api/runtime/resources?${params.toString()}`)) as {
		resources: RuntimeResourcesResponse;
	};
	return response.resources;
}

export async function loadPackageDetailsRequest(options: {
	get?: PackageApiRequest;
	name: string;
}): Promise<PackageSummary> {
	const get = options.get || ((path: string, init?: RequestInit) => api<unknown>(path, init));
	const response = (await get(`/api/packages/${encodeURIComponent(options.name)}`)) as { package: PackageSummary };
	return response.package;
}

export async function installPackageRequest(options: {
	post?: PackageApiRequest;
	scope: PackageScope;
	source: string;
	workspaceId: string;
}): Promise<PackageActionEnvelope> {
	return packageMutationRequest({
		path: "/api/packages/install",
		post: options.post,
		body: createPackageMutationBody(options),
	});
}

export async function removePackageRequest(options: {
	post?: PackageApiRequest;
	scope: PackageScope;
	source: string;
	workspaceId: string;
}): Promise<PackageActionEnvelope> {
	return packageMutationRequest({
		path: "/api/packages/remove",
		post: options.post,
		body: createPackageMutationBody(options),
	});
}

export async function updatePackageRequest(options: {
	post?: PackageApiRequest;
	scope: PackageScope;
	source?: string;
	workspaceId: string;
}): Promise<PackageActionEnvelope> {
	return packageMutationRequest({
		path: "/api/packages/update",
		post: options.post,
		body: createPackageMutationBody(options),
	});
}

export async function setPackageEnabledRequest(options: {
	enabled: boolean;
	post?: PackageApiRequest;
	scope: PackageScope;
	source: string;
	workspaceId: string;
}): Promise<{ packages: InstalledPackage[]; result: PackageActionResult }> {
	const path = options.enabled ? "/api/packages/enable" : "/api/packages/disable";
	const response = await packageMutationRequest({
		path,
		post: options.post,
		body: createPackageMutationBody(options),
	});
	return response as { packages: InstalledPackage[]; result: PackageActionResult };
}

export async function cancelPackageJobRequest(options: {
	jobId: string;
	post?: PackageApiRequest;
}): Promise<PackageJob> {
	const post = options.post || ((path: string, init?: RequestInit) => api<unknown>(path, init));
	const response = (await post(`/api/packages/jobs/${encodeURIComponent(options.jobId)}/cancel`, {
		method: "POST",
	})) as { job: PackageJob };
	return response.job;
}

export async function reloadPackageResourcesRequest(options: {
	post?: PackageApiRequest;
	sessionId: string;
	workspaceId: string;
}): Promise<PackageActionEnvelope> {
	return packageMutationRequest({
		path: "/api/packages/reload",
		post: options.post,
		body: { workspaceId: options.workspaceId, sessionId: options.sessionId },
	});
}

function createPackageMutationBody(options: { scope: PackageScope; source?: string; workspaceId: string }): string {
	return JSON.stringify({
		source: options.source,
		scope: options.scope,
		workspaceId: options.workspaceId,
		trustAccepted: true,
	});
}

async function packageMutationRequest(options: {
	body: string | { sessionId: string; workspaceId: string };
	path: string;
	post?: PackageApiRequest;
}): Promise<PackageActionEnvelope> {
	const post = options.post || ((path: string, init?: RequestInit) => api<unknown>(path, init));
	return (await post(options.path, {
		method: "POST",
		body: typeof options.body === "string" ? options.body : JSON.stringify(options.body),
	})) as PackageActionEnvelope;
}
