import type { PackageCatalogResponse, PackageSummary, PackageType } from "../shared/types.js";
import type { PackageCatalogCache } from "./package-catalog-cache.js";
import { isReservedPackageRoute } from "./package-route-request.js";

export interface PackageCatalogQuery {
	page: number;
	query?: string;
	type?: PackageType;
}

export function readPackageCatalogQuery(searchParams: URLSearchParams): PackageCatalogQuery {
	return {
		query: searchParams.get("query") || undefined,
		type: (searchParams.get("type") || undefined) as PackageType | undefined,
		page: Number(searchParams.get("page") || "1"),
	};
}

export async function loadPackageCatalog(options: {
	catalogCache: PackageCatalogCache;
	searchParams: URLSearchParams;
}): Promise<PackageCatalogResponse> {
	return options.catalogCache.getWithMetadata(readPackageCatalogQuery(options.searchParams));
}

export async function findCatalogPackage(options: {
	catalogCache: PackageCatalogCache;
	packageName: string;
}): Promise<PackageSummary | undefined | false> {
	const packageName = options.packageName.trim();
	if (!packageName || isReservedPackageRoute(packageName)) return false;
	const normalizedName = packageName.toLowerCase();
	const matches = await options.catalogCache.get({ query: packageName });
	return matches.find((pkg) => pkg.name.toLowerCase() === normalizedName);
}
