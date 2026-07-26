import type { InstalledPackage, PackageActionResult, PackageScope, PackageSummary } from "../shared/types.js";
import {
	installPackageRequest,
	type PackageActionEnvelope,
	type PackageApiRequest,
	removePackageRequest,
	setPackageEnabledRequest,
	updatePackageRequest,
} from "./package-api-client.js";
import { getPackageInstallSource, getPackageInstallTrustText } from "./package-client-state.js";
import { resourceDisplayName } from "./resource-display.js";

type ConfirmPrompt = (message: string) => boolean;

export type PackageMutationCommandResult =
	| { status: "skipped" }
	| { envelope: PackageActionEnvelope; status: "operation" }
	| { packages: InstalledPackage[]; result: PackageActionResult; status: "settings-updated" };

export async function installPackageFromPanel(options: {
	confirmPrompt: ConfirmPrompt;
	packageScope: PackageScope;
	pkg: PackageSummary;
	post?: PackageApiRequest;
	workspaceId: string;
}): Promise<PackageMutationCommandResult> {
	const source = getPackageInstallSource(options.pkg);
	if (!options.confirmPrompt(getPackageInstallTrustText(options.pkg, source))) return { status: "skipped" };
	return {
		status: "operation",
		envelope: await installPackageRequest({
			source,
			scope: options.packageScope,
			workspaceId: options.workspaceId,
			post: options.post,
		}),
	};
}

export async function removePackageFromPanel(options: {
	confirmPrompt: ConfirmPrompt;
	packageScope: PackageScope;
	post?: PackageApiRequest;
	source: string;
	workspaceId: string;
}): Promise<PackageMutationCommandResult> {
	if (!options.confirmPrompt(`Remove ${options.source} from ${options.packageScope} package settings?`)) {
		return { status: "skipped" };
	}
	return {
		status: "operation",
		envelope: await removePackageRequest({
			source: options.source,
			scope: options.packageScope,
			workspaceId: options.workspaceId,
			post: options.post,
		}),
	};
}

export async function updatePackageFromPanel(options: {
	confirmPrompt: ConfirmPrompt;
	packageScope: PackageScope;
	post?: PackageApiRequest;
	source?: string;
	workspaceId: string;
}): Promise<PackageMutationCommandResult> {
	const label = options.source ? resourceDisplayName(options.source) : `all ${options.packageScope} packages`;
	if (!options.confirmPrompt(`Update ${label}?`)) return { status: "skipped" };
	return {
		status: "operation",
		envelope: await updatePackageRequest({
			source: options.source,
			scope: options.packageScope,
			workspaceId: options.workspaceId,
			post: options.post,
		}),
	};
}

export async function setPackageEnabledFromPanel(options: {
	confirmPrompt: ConfirmPrompt;
	enabled: boolean;
	packageScope: PackageScope;
	post?: PackageApiRequest;
	source: string;
	workspaceId: string;
}): Promise<PackageMutationCommandResult> {
	const actionLabel = options.enabled ? "Enable" : "Disable";
	if (!options.confirmPrompt(`${actionLabel} ${options.source} in ${options.packageScope} package settings?`)) {
		return { status: "skipped" };
	}
	const { packages, result } = await setPackageEnabledRequest({
		source: options.source,
		enabled: options.enabled,
		scope: options.packageScope,
		workspaceId: options.workspaceId,
		post: options.post,
	});
	return { status: "settings-updated", packages, result };
}
