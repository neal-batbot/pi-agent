import type {
	InstalledPackage,
	PackageCatalogMetadata,
	PackageScope,
	PackageSummary,
	PackageType,
	RuntimeResourcesResponse,
} from "../shared/types.js";
import {
	loadInstalledPackagesRequest,
	loadPackageCatalogRequest,
	loadPackageDetailsRequest,
	loadPackageJobsRequest,
	loadRuntimeResourcesRequest,
	type PackageApiRequest,
} from "./package-api-client.js";
import { errorMessage } from "./workbench-audit.js";

export const EMPTY_RUNTIME_RESOURCES: RuntimeResourcesResponse = {
	extensions: [],
	skills: [],
	prompts: [],
	themes: [],
	agents: [],
	commands: [],
};

export type PackageLoadResult<T> =
	| { status: "completed"; value: T }
	| { auditTitle?: string; message: string; status: "failed" };

export async function loadPackageCatalogForPanel(options: {
	get?: PackageApiRequest;
	page: number;
	query: string;
	type: PackageType | "all";
}): Promise<PackageLoadResult<{ catalog: PackageCatalogMetadata; packages: PackageSummary[] }>> {
	try {
		const { packages, catalog } = await loadPackageCatalogRequest(options);
		return { status: "completed", value: { packages: packages.slice(0, 50), catalog } };
	} catch (error) {
		return { status: "failed", message: errorMessage(error) };
	}
}

export async function loadInstalledPackagesForPanel(options: {
	get?: PackageApiRequest;
	scope: PackageScope;
	workspaceId: string;
}): Promise<PackageLoadResult<InstalledPackage[]>> {
	try {
		return { status: "completed", value: await loadInstalledPackagesRequest(options) };
	} catch (error) {
		return {
			status: "failed",
			message: `Installed packages unavailable: ${errorMessage(error)}`,
			auditTitle: "Installed packages unavailable",
		};
	}
}

export async function loadPackageJobsForPanel(
	options: { get?: PackageApiRequest } = {},
): Promise<PackageLoadResult<Awaited<ReturnType<typeof loadPackageJobsRequest>>>> {
	try {
		return { status: "completed", value: await loadPackageJobsRequest(options) };
	} catch (error) {
		return {
			status: "failed",
			message: `Package jobs unavailable: ${errorMessage(error)}`,
			auditTitle: "Package jobs unavailable",
		};
	}
}

export async function loadRuntimeResourcesForPanel(options: {
	get?: PackageApiRequest;
	workspaceId: string;
}): Promise<PackageLoadResult<RuntimeResourcesResponse>> {
	if (!options.workspaceId) return { status: "completed", value: EMPTY_RUNTIME_RESOURCES };
	try {
		return { status: "completed", value: await loadRuntimeResourcesRequest(options) };
	} catch (error) {
		return {
			status: "failed",
			message: errorMessage(error),
			auditTitle: "Runtime resources unavailable",
		};
	}
}

export async function loadPackageDetailsForPanel(options: {
	get?: PackageApiRequest;
	name: string;
}): Promise<PackageLoadResult<PackageSummary>> {
	try {
		return { status: "completed", value: await loadPackageDetailsRequest(options) };
	} catch (error) {
		return {
			status: "failed",
			message: `Package details unavailable: ${errorMessage(error)}`,
			auditTitle: "Package details unavailable",
		};
	}
}
