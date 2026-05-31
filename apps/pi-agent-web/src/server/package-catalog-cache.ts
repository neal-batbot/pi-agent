import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { PackageCatalogMetadata, PackageSummary } from "../shared/types.js";
import {
	fetchPackageCatalogResult,
	type PackageCatalogFetchResult,
	type PackageCatalogQuery,
	type PackageCatalogStats,
} from "./package-market.js";

interface PackageCatalogCacheOptions {
	ttlMs?: number;
	now?: () => number;
	fetchCatalog?: (query: PackageCatalogQuery) => Promise<PackageSummary[] | PackageCatalogFetchResult>;
	filePath?: string;
}

interface PackageCatalogCacheEntry {
	expiresAt: number;
	result: Promise<PackageCatalogCacheResult>;
}

export interface PackageCatalogCacheResult {
	packages: PackageSummary[];
	catalog: PackageCatalogMetadata;
}

interface PackageCatalogCacheFile {
	entries?: Record<string, PackageCatalogDiskEntry>;
}

interface PackageCatalogDiskEntry {
	updatedAt: number;
	packages: PackageSummary[];
	stats?: PackageCatalogStats;
}

const DEFAULT_PACKAGE_CATALOG_TTL_MS = 5 * 60 * 1_000;

export class PackageCatalogCache {
	private readonly ttlMs: number;
	private readonly now: () => number;
	private readonly fetchCatalog: (query: PackageCatalogQuery) => Promise<PackageSummary[] | PackageCatalogFetchResult>;
	private readonly filePath: string | undefined;
	private readonly entries = new Map<string, PackageCatalogCacheEntry>();

	constructor(options: PackageCatalogCacheOptions = {}) {
		this.ttlMs = options.ttlMs ?? DEFAULT_PACKAGE_CATALOG_TTL_MS;
		this.now = options.now ?? Date.now;
		this.fetchCatalog = options.fetchCatalog ?? fetchPackageCatalogResult;
		this.filePath = options.filePath;
	}

	async get(query: PackageCatalogQuery = {}): Promise<PackageSummary[]> {
		return (await this.getWithMetadata(query)).packages;
	}

	getWithMetadata(query: PackageCatalogQuery = {}): Promise<PackageCatalogCacheResult> {
		const cacheKey = createCatalogCacheKey(query);
		const currentTime = this.now();
		const cached = this.entries.get(cacheKey);
		if (cached && cached.expiresAt > currentTime) {
			return cached.result.then((result) => ({
				...result,
				catalog: {
					...result.catalog,
					source: "memory-cache",
					cached: true,
					stale: false,
				},
			}));
		}

		const result = this.fetchCatalog(query)
			.then(async (fetched) => {
				const normalized = normalizeCatalogFetchResult(fetched);
				await this.writeDiskEntry(cacheKey, normalized);
				return {
					packages: normalized.packages,
					catalog: {
						source: "live",
						cached: false,
						stale: false,
						updatedAt: new Date(this.now()).toISOString(),
						...normalized.stats,
					},
				} satisfies PackageCatalogCacheResult;
			})
			.catch(async (error: unknown) => {
				const diskEntry = await this.readDiskEntry(cacheKey);
				if (diskEntry) {
					return {
						packages: diskEntry.packages,
						catalog: {
							source: "disk-cache",
							cached: true,
							stale: true,
							updatedAt: new Date(diskEntry.updatedAt).toISOString(),
							...diskEntry.stats,
						},
					} satisfies PackageCatalogCacheResult;
				}
				this.entries.delete(cacheKey);
				throw error;
			});
		this.entries.set(cacheKey, { expiresAt: currentTime + this.ttlMs, result });
		return result;
	}

	clear(): void {
		this.entries.clear();
	}

	private async writeDiskEntry(cacheKey: string, result: PackageCatalogFetchResult): Promise<void> {
		if (!this.filePath) return;
		const file = await this.readDiskFile();
		await mkdir(dirname(this.filePath), { recursive: true });
		await writeFile(
			this.filePath,
			`${JSON.stringify(
				{
					entries: {
						...(file.entries ?? {}),
						[cacheKey]: {
							updatedAt: this.now(),
							packages: result.packages,
							stats: result.stats,
						},
					},
				} satisfies PackageCatalogCacheFile,
				null,
				"\t",
			)}\n`,
			"utf8",
		);
	}

	private async readDiskEntry(cacheKey: string): Promise<PackageCatalogDiskEntry | undefined> {
		return (await this.readDiskFile()).entries?.[cacheKey];
	}

	private async readDiskFile(): Promise<PackageCatalogCacheFile> {
		if (!this.filePath) return {};
		try {
			const parsed = JSON.parse(await readFile(this.filePath, "utf8")) as unknown;
			if (!isRecord(parsed) || !isRecord(parsed.entries)) return {};
			const entries = Object.fromEntries(
				Object.entries(parsed.entries).flatMap(([cacheKey, entry]) => {
					const normalized = readDiskEntry(entry);
					return normalized ? [[cacheKey, normalized]] : [];
				}),
			);
			return { entries };
		} catch {
			return {};
		}
	}
}

function createCatalogCacheKey(query: PackageCatalogQuery): string {
	return JSON.stringify({
		query: query.query?.trim() || undefined,
		type: query.type,
		page: query.page && query.page > 1 ? query.page : 1,
	});
}

function readDiskEntry(value: unknown): PackageCatalogDiskEntry | undefined {
	if (!isRecord(value) || typeof value.updatedAt !== "number" || !Array.isArray(value.packages)) return undefined;
	const packages = value.packages.filter(isPackageSummary);
	if (packages.length !== value.packages.length) return undefined;
	return { updatedAt: value.updatedAt, packages, stats: readCatalogStats(value.stats) };
}

function normalizeCatalogFetchResult(value: PackageSummary[] | PackageCatalogFetchResult): PackageCatalogFetchResult {
	return Array.isArray(value) ? { packages: value, stats: {} } : value;
}

function readCatalogStats(value: unknown): PackageCatalogStats | undefined {
	if (!isRecord(value)) return undefined;
	const pageStart = readPositiveInteger(value.pageStart);
	const pageEnd = readPositiveInteger(value.pageEnd);
	const totalCount = readPositiveInteger(value.totalCount);
	if (!pageStart && !pageEnd && !totalCount) return undefined;
	return {
		...(pageStart ? { pageStart } : {}),
		...(pageEnd ? { pageEnd } : {}),
		...(totalCount ? { totalCount } : {}),
	};
}

function readPositiveInteger(value: unknown): number | undefined {
	return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

function isPackageSummary(value: unknown): value is PackageSummary {
	if (!isRecord(value)) return false;
	return (
		typeof value.name === "string" &&
		typeof value.description === "string" &&
		Array.isArray(value.types) &&
		value.types.every((type) => typeof type === "string") &&
		typeof value.installCommand === "string" &&
		typeof value.risk === "string" &&
		typeof value.riskReason === "string"
	);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}
