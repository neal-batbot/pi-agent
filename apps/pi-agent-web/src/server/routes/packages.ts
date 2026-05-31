import type { SessionDaemon } from "../../sessiond/session-daemon.js";
import type { PackageActionResult, PackageScope } from "../../shared/types.js";
import { type ApiRequestContext, decodePathSegment, notFound, readJson, sendJson } from "../http.js";
import { findCatalogPackage, loadPackageCatalog } from "../package-catalog-actions.js";
import type { PackageCatalogCache } from "../package-catalog-cache.js";
import { cancelPackageJob, enqueuePackageActionJob, packageJobAbortRegistry } from "../package-job-runner.js";
import type { PackageJobStore } from "../package-jobs.js";
import {
	getGlobalPiSettingsFile,
	getProjectPiSettingsFile,
	listInstalledPackages,
	resolveRuntimeResources,
} from "../package-market.js";
import { type PackageActionProcessInput, runPackageActionInProcess } from "../package-process-runner.js";
import {
	createMissingPackageTrustError,
	packageScopeFromValue,
	readOptionalPackageSourceValue,
	readRequiredPackageSource,
} from "../package-route-request.js";
import { setPackageEnabledWithAudit } from "../package-settings-actions.js";
import type { WorkbenchEventStore } from "../workbench-event-store.js";
import { createPackageWorkbenchEvent } from "../workbench-events.js";
import type { ProjectLookup } from "./projects.js";

type PackageActionRunner = (input: PackageActionProcessInput, signal: AbortSignal) => Promise<PackageActionResult>;

interface PackageRouteDependencies {
	daemon: SessionDaemon;
	lookup: ProjectLookup;
	workbenchEventStore: WorkbenchEventStore;
	catalogCache: PackageCatalogCache;
	packageJobStore: PackageJobStore;
	packageActionRunner?: PackageActionRunner;
}

export async function handlePackageRoutes(
	{ request, response, url, segments, method }: ApiRequestContext,
	{
		daemon,
		lookup,
		workbenchEventStore,
		catalogCache,
		packageJobStore,
		packageActionRunner = runPackageActionInProcess,
	}: PackageRouteDependencies,
): Promise<boolean> {
	if (method === "GET" && url.pathname === "/api/packages/catalog") {
		const catalog = await loadPackageCatalog({ catalogCache, searchParams: url.searchParams });
		sendJson(response, 200, catalog);
		return true;
	}
	if (method === "GET" && segments[0] === "api" && segments[1] === "packages" && segments[2] === "jobs") {
		const jobId = decodePathSegment(segments[3]);
		if (!jobId) {
			sendJson(response, 200, { jobs: await packageJobStore.list() });
			return true;
		}
		const job = jobId ? await packageJobStore.get(jobId) : undefined;
		if (!job) {
			notFound(response);
			return true;
		}
		sendJson(response, 200, { job });
		return true;
	}
	if (
		method === "POST" &&
		segments[0] === "api" &&
		segments[1] === "packages" &&
		segments[2] === "jobs" &&
		segments[4] === "cancel"
	) {
		const jobId = decodePathSegment(segments[3]);
		const job = jobId
			? await cancelPackageJob(packageJobStore, workbenchEventStore, jobId, packageJobAbortRegistry)
			: undefined;
		if (!job) {
			notFound(response);
			return true;
		}
		sendJson(response, 200, { job });
		return true;
	}
	if (method === "GET" && url.pathname === "/api/packages/installed") {
		const scope = packageScopeFromValue(url.searchParams.get("scope"));
		const workspaceId = url.searchParams.get("workspaceId") || undefined;
		const workspace = workspaceId ? await lookup.findWorkspace(workspaceId) : undefined;
		if (scope === "project" && !workspace) {
			sendJson(response, 200, { packages: [] });
			return true;
		}
		sendJson(response, 200, {
			packages: await listInstalledPackages(scope, workspace?.path),
		});
		return true;
	}
	if (method === "GET" && url.pathname === "/api/runtime/resources") {
		const workspaceId = url.searchParams.get("workspaceId") || undefined;
		const workspace = workspaceId ? await lookup.findWorkspace(workspaceId) : undefined;
		sendJson(response, 200, { resources: await resolveRuntimeResources(workspace?.path) });
		return true;
	}
	if (method === "GET" && segments[0] === "api" && segments[1] === "packages" && segments.length === 3) {
		const packageName = decodePathSegment(segments[2]);
		if (!packageName) return false;
		const pkg = await findCatalogPackage({ catalogCache, packageName });
		if (pkg === false) return false;
		if (!pkg) {
			notFound(response);
			return true;
		}
		sendJson(response, 200, { package: pkg });
		return true;
	}
	if (method === "POST" && url.pathname === "/api/packages/install") {
		const body = await readJson(request);
		const scope = packageScopeFromValue(body.scope);
		const workspace = typeof body.workspaceId === "string" ? await lookup.findWorkspace(body.workspaceId) : undefined;
		if (scope === "project" && !workspace) {
			sendJson(response, 400, { error: "Project-scoped package installs require a workspaceId" });
			return true;
		}
		const source = readRequiredPackageSource(body.source);
		if (!source) {
			sendJson(response, 400, { error: "Package source is required" });
			return true;
		}
		if (rejectMissingPackageTrust(response, "install", body.trustAccepted, source, scope)) return true;
		const job = await enqueuePackageActionJob({
			action: "install",
			source,
			scope,
			workspaceId: workspace?.id,
			workspacePath: workspace?.path,
			packageJobStore,
			workbenchEventStore,
			packageActionRunner,
		});
		sendJson(response, 202, { job, result: job });
		return true;
	}
	if (method === "POST" && (url.pathname === "/api/packages/enable" || url.pathname === "/api/packages/disable")) {
		const body = await readJson(request);
		const scope = packageScopeFromValue(body.scope);
		const workspace = typeof body.workspaceId === "string" ? await lookup.findWorkspace(body.workspaceId) : undefined;
		if (scope === "project" && !workspace) {
			sendJson(response, 400, { error: "Project-scoped package changes require a workspaceId" });
			return true;
		}
		const settingsFile =
			scope === "global" ? getGlobalPiSettingsFile() : workspace && getProjectPiSettingsFile(workspace.path);
		if (!settingsFile) {
			notFound(response);
			return true;
		}
		const source = readRequiredPackageSource(body.source);
		if (!source) {
			sendJson(response, 400, { error: "Package source is required" });
			return true;
		}
		const enabled = url.pathname.endsWith("/enable");
		if (rejectMissingPackageTrust(response, enabled ? "enable" : "disable", body.trustAccepted, source, scope)) {
			return true;
		}
		const result = await setPackageEnabledWithAudit({
			settingsFile,
			source,
			scope,
			enabled,
			workspaceId: workspace?.id,
			workbenchEventStore,
		});
		sendJson(response, 200, result);
		return true;
	}
	if (method === "POST" && url.pathname === "/api/packages/remove") {
		const body = await readJson(request);
		const scope = packageScopeFromValue(body.scope);
		const workspace = typeof body.workspaceId === "string" ? await lookup.findWorkspace(body.workspaceId) : undefined;
		if (scope === "project" && !workspace) {
			sendJson(response, 400, { error: "Project-scoped package removals require a workspaceId" });
			return true;
		}
		const source = readRequiredPackageSource(body.source);
		if (!source) {
			sendJson(response, 400, { error: "Package source is required" });
			return true;
		}
		if (rejectMissingPackageTrust(response, "remove", body.trustAccepted, source, scope)) return true;
		const job = await enqueuePackageActionJob({
			action: "remove",
			source,
			scope,
			workspaceId: workspace?.id,
			workspacePath: workspace?.path,
			packageJobStore,
			workbenchEventStore,
			packageActionRunner,
		});
		sendJson(response, 202, {
			job,
			result: job,
		});
		return true;
	}
	if (method === "POST" && url.pathname === "/api/packages/update") {
		const body = await readJson(request);
		const workspace = typeof body.workspaceId === "string" ? await lookup.findWorkspace(body.workspaceId) : undefined;
		const source = readOptionalPackageSource(body, response);
		if (source === false) return true;
		const scope = packageScopeFromValue(body.scope);
		if (scope === "project" && !workspace) {
			sendJson(response, 400, { error: "Project-scoped package updates require a workspaceId" });
			return true;
		}
		if (rejectMissingPackageTrust(response, "update", body.trustAccepted, source, scope)) return true;
		const job = await enqueuePackageActionJob({
			action: "update",
			source,
			scope,
			workspaceId: workspace?.id,
			workspacePath: workspace?.path,
			packageJobStore,
			workbenchEventStore,
			packageActionRunner,
		});
		sendJson(response, 202, {
			job,
			result: job,
		});
		return true;
	}
	if (method === "POST" && url.pathname === "/api/packages/reload") {
		const body = await readJson(request);
		const workspace = typeof body.workspaceId === "string" ? await lookup.findWorkspace(body.workspaceId) : undefined;
		const events: string[] = [];
		if (typeof body.sessionId === "string" && body.sessionId) {
			await daemon.reload(body.sessionId);
			events.push(`runtime:reload:${body.sessionId}`);
		} else {
			events.push("runtime:reload:no-active-session");
		}
		const result = { action: "reload" as const, events };
		await workbenchEventStore.append(createPackageWorkbenchEvent(result, workspace?.id));
		sendJson(response, 200, { result });
		return true;
	}
	return false;
}

function readOptionalPackageSource(
	body: Record<string, unknown>,
	response: ApiRequestContext["response"],
): string | undefined | false {
	const source = readOptionalPackageSourceValue(body);
	if (source === false) {
		sendJson(response, 400, { error: "Package source is required" });
		return false;
	}
	return source;
}

function rejectMissingPackageTrust(
	response: ApiRequestContext["response"],
	action: PackageActionResult["action"],
	trustAccepted: unknown,
	source: string | undefined,
	scope: PackageScope,
): boolean {
	const trustError = createMissingPackageTrustError({ action, source, scope, trustAccepted });
	if (!trustError) return false;
	sendJson(response, 409, trustError);
	return true;
}
