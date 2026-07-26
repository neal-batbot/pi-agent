import { describe, expect, it } from "vitest";
import {
	findCatalogPackage,
	loadPackageCatalog,
	readPackageCatalogQuery,
} from "../src/server/package-catalog-actions.js";
import { PackageCatalogCache } from "../src/server/package-catalog-cache.js";
import type { PackageSummary } from "../src/shared/types.js";

describe("package catalog actions", () => {
	it("reads catalog query parameters", () => {
		expect(readPackageCatalogQuery(new URLSearchParams("query=subagents&type=extension&page=3"))).toEqual({
			query: "subagents",
			type: "extension",
			page: 3,
		});
		expect(readPackageCatalogQuery(new URLSearchParams())).toEqual({ query: undefined, type: undefined, page: 1 });
	});

	it("loads catalog responses through the cache with metadata", async () => {
		const cache = new PackageCatalogCache({
			fetchCatalog: async (query) => ({
				packages: [createPackage(`pkg-${query.query ?? "all"}`)],
				stats: { pageStart: 1, pageEnd: 1, totalCount: 1 },
			}),
		});

		await expect(
			loadPackageCatalog({
				catalogCache: cache,
				searchParams: new URLSearchParams("query=demo&type=skill&page=2"),
			}),
		).resolves.toMatchObject({
			packages: [{ name: "pkg-demo" }],
			catalog: { pageStart: 1, pageEnd: 1, totalCount: 1 },
		});
	});

	it("finds exact package details and rejects reserved routes", async () => {
		const cache = new PackageCatalogCache({
			fetchCatalog: async () => [createPackage("pi-subagents"), createPackage("pi-subagents-extra")],
		});

		await expect(findCatalogPackage({ catalogCache: cache, packageName: "pi-subagents" })).resolves.toMatchObject({
			name: "pi-subagents",
		});
		await expect(findCatalogPackage({ catalogCache: cache, packageName: "catalog" })).resolves.toBe(false);
		await expect(findCatalogPackage({ catalogCache: cache, packageName: "missing" })).resolves.toBeUndefined();
	});
});

function createPackage(name: string): PackageSummary {
	return {
		name,
		description: "Test package",
		types: ["package"],
		installCommand: `pi install npm:${name}`,
		risk: "low",
		riskReason: "No privileged extension resources were detected.",
	};
}
