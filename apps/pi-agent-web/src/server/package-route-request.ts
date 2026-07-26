import type { PackageActionResult, PackageScope } from "../shared/types.js";

const RESERVED_PACKAGE_ROUTES = new Set([
	"catalog",
	"installed",
	"jobs",
	"install",
	"remove",
	"enable",
	"disable",
	"update",
	"reload",
]);

export interface PackageTrustError {
	error: string;
	action: PackageActionResult["action"];
	source: string | undefined;
	scope: PackageScope;
}

export function packageScopeFromValue(value: unknown): PackageScope {
	return value === "global" ? "global" : "project";
}

export function readRequiredPackageSource(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const source = value.trim();
	return source || undefined;
}

export function readOptionalPackageSourceValue(body: Record<string, unknown>): string | undefined | false {
	if (!("source" in body) || body.source === undefined) return undefined;
	return readRequiredPackageSource(body.source) || false;
}

export function isReservedPackageRoute(value: string): boolean {
	return RESERVED_PACKAGE_ROUTES.has(value);
}

export function createMissingPackageTrustError(options: {
	action: PackageActionResult["action"];
	scope: PackageScope;
	source: string | undefined;
	trustAccepted: unknown;
}): PackageTrustError | undefined {
	if (options.trustAccepted === true) return undefined;
	return {
		error: `Package ${options.action === "install" ? "installation" : options.action} requires explicit trustAccepted confirmation`,
		action: options.action,
		source: options.source,
		scope: options.scope,
	};
}
