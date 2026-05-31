import type { InstalledPackage, PackageActionResult, PackageScope } from "../shared/types.js";
import { setPackageEnabled } from "./package-market.js";
import type { WorkbenchEventStore } from "./workbench-event-store.js";
import { createPackageWorkbenchEvent } from "./workbench-events.js";

export async function setPackageEnabledWithAudit(options: {
	enabled: boolean;
	scope: PackageScope;
	settingsFile: string;
	source: string;
	workspaceId: string | undefined;
	workbenchEventStore: WorkbenchEventStore;
}): Promise<{ packages: InstalledPackage[]; result: PackageActionResult }> {
	const packages = await setPackageEnabled(options.settingsFile, options.source, options.scope, options.enabled);
	const result: PackageActionResult = {
		action: options.enabled ? "enable" : "disable",
		source: options.source,
		scope: options.scope,
		events: [`package:${options.enabled ? "enable" : "disable"}:${options.source}`],
	};
	await options.workbenchEventStore.append(createPackageWorkbenchEvent(result, options.workspaceId));
	return { packages, result };
}
