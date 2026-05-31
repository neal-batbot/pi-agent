import { readFile } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createPiAgentRuntime } from "../sessiond/pi-runtime.js";
import { SessionDaemon } from "../sessiond/session-daemon.js";
import type { DaemonEvent } from "../shared/types.js";
import { ArchiveStore } from "./archive-store.js";
import { ExtensionUiRequestRegistry } from "./extension-ui-requests.js";
import { createHealthResponse } from "./health.js";
import { type ApiRequestContext, isBadRequestError, notFound, sendJson } from "./http.js";
import { listModelSummaries } from "./model-catalog.js";
import { PackageCatalogCache } from "./package-catalog-cache.js";
import { PackageJobStore } from "./package-jobs.js";
import {
	getArchivedSessionsFile,
	getPackageCatalogCacheFile,
	getPackageJobsFile,
	getProjectsFile,
	getSessionMetadataFile,
	getWorkbenchEventsFile,
} from "./paths.js";
import { ProjectStore } from "./project-store.js";
import { recordInterruptedSessionRuntimeEvents } from "./restart-recovery.js";
import { handlePackageRoutes } from "./routes/packages.js";
import { handlePluginRoutes } from "./routes/plugins.js";
import { createProjectLookup, handleProjectRoutes } from "./routes/projects.js";
import { createSessionLookup, handleSessionRoutes } from "./routes/sessions.js";
import { handleWorkbenchRoutes } from "./routes/workbench.js";
import { SessionMetadataStore } from "./session-metadata-store.js";
import { resolveStaticAssetRequest, sendMissingClientHtml } from "./static-assets.js";
import { acceptWebSocket } from "./websocket.js";
import { WorkbenchEventStore } from "./workbench-event-store.js";
import { createDaemonWorkbenchEvent } from "./workbench-events.js";

const port = Number(process.env.PI_AGENT_WEB_PORT || process.env.PORT || 8504);
const host = process.env.PI_AGENT_WEB_HOST || "127.0.0.1";
const projectStore = new ProjectStore(getProjectsFile());
const archiveStore = new ArchiveStore(getArchivedSessionsFile());
const sessionMetadataStore = new SessionMetadataStore(getSessionMetadataFile());
const workbenchEventStore = new WorkbenchEventStore(getWorkbenchEventsFile());
const catalogCache = new PackageCatalogCache({ filePath: getPackageCatalogCacheFile() });
const packageJobStore = new PackageJobStore(undefined, getPackageJobsFile());
const daemon = new SessionDaemon(createPiAgentRuntime);
const extensionUiRequests = new ExtensionUiRequestRegistry();
const projectLookup = createProjectLookup(projectStore);
const sessionLookup = createSessionLookup({ archiveStore, daemon, lookup: projectLookup, sessionMetadataStore });
const clientDistDir = resolve(fileURLToPath(new URL("../../dist/client", import.meta.url)));

const interruptedRuntimeMessage = "Session runtime was interrupted by server restart";
const interruptedSessionIds = await sessionMetadataStore.markInterruptedStreamingSessions(interruptedRuntimeMessage);
if (interruptedSessionIds.length > 0) {
	await recordInterruptedSessionRuntimeEvents({
		interruptedSessionIds,
		message: interruptedRuntimeMessage,
		sessionLookup,
		workbenchEventStore,
	});
	console.warn(
		`Marked ${interruptedSessionIds.length} interrupted Pi Agent Web session runtime${
			interruptedSessionIds.length === 1 ? "" : "s"
		} as error after server restart.`,
	);
}

function appendDaemonWorkbenchEvent(event: DaemonEvent): void {
	void sessionMetadataStore.setStatus(event.sessionId, event.status).catch(() => undefined);
	if (event.status !== "streaming") {
		void sessionMetadataStore.clearActivePrompt(event.sessionId).catch(() => undefined);
	}
	void sessionLookup
		.findSession(event.sessionId)
		.then((found) => workbenchEventStore.append(createDaemonWorkbenchEvent(event, found?.workspace.id)))
		.catch(() => undefined);
}

daemon.subscribeAll(appendDaemonWorkbenchEvent);

async function handleApi(context: ApiRequestContext): Promise<void> {
	const { response, url, method } = context;

	if (method === "GET" && url.pathname === "/api/health") {
		sendJson(
			response,
			200,
			await createHealthResponse({
				models: listModelSummaries(),
				packageJobStore,
				runtime: daemon,
			}),
		);
		return;
	}
	if (method === "GET" && url.pathname === "/api/models") {
		sendJson(response, 200, { models: listModelSummaries() });
		return;
	}
	if (
		await handlePackageRoutes(context, {
			daemon,
			lookup: projectLookup,
			workbenchEventStore,
			catalogCache,
			packageJobStore,
		})
	)
		return;
	if (await handleProjectRoutes(context, projectStore, projectLookup)) return;
	if (await handleWorkbenchRoutes(context, { lookup: projectLookup, workbenchEventStore })) return;
	if (
		await handlePluginRoutes(context, {
			daemon,
			extensionUiRequests,
			sessionLookup,
			sessionMetadataStore,
			workbenchEventStore,
		})
	)
		return;
	if (
		await handleSessionRoutes(
			context,
			{ archiveStore, daemon, lookup: projectLookup, sessionMetadataStore, workbenchEventStore },
			sessionLookup,
		)
	)
		return;
	notFound(response);
}

async function serveStatic(response: ServerResponse, url: URL, method: string): Promise<void> {
	const staticAsset = resolveStaticAssetRequest({ clientDistDir, method, pathname: url.pathname });
	if (staticAsset.type === "missing-client") {
		sendMissingClientHtml(response);
		return;
	}
	if (staticAsset.type === "not-found") {
		notFound(response);
		return;
	}
	response.writeHead(200, { "content-type": `${staticAsset.contentType}; charset=utf-8` });
	response.end(await readFile(staticAsset.filePath));
}

const server = createServer((request, response) => {
	const url = new URL(request.url || "/", `http://${request.headers.host || `${host}:${port}`}`);
	const context = {
		request,
		response,
		url,
		segments: url.pathname.split("/").filter(Boolean),
		method: request.method || "GET",
	};
	void (url.pathname.startsWith("/api/") ? handleApi(context) : serveStatic(response, url, context.method)).catch(
		(error) => {
			if (isBadRequestError(error)) {
				sendJson(response, error.status, { error: error.message });
				return;
			}
			sendJson(response, 500, { error: error instanceof Error ? error.message : String(error) });
		},
	);
});

server.on("upgrade", (request, socket) => {
	const url = new URL(request.url || "/", `http://${request.headers.host || `${host}:${port}`}`);
	const scopedMatch = url.pathname.match(/^\/api\/workspaces\/([^/]+)\/sessions\/([^/]+)\/events$/);
	const legacyMatch = url.pathname.match(/^\/api\/sessions\/([^/]+)\/events$/);
	const sessionId = scopedMatch
		? decodeURIComponent(scopedMatch[2] || "")
		: legacyMatch && decodeURIComponent(legacyMatch[1] || "");
	if (!sessionId) {
		socket.destroy();
		return;
	}
	const peer = acceptWebSocket(request, socket);
	if (!peer) return;
	const unsubscribe = daemon.subscribe(sessionId, (event) => peer.sendJson(event));
	peer.onClose(unsubscribe);
	peer.sendJson({ type: "runtime_started", sessionId, status: daemon.getStatus(sessionId) });
});

server.listen(port, host, () => {
	console.log(`Pi Agent Web listening on http://${host}:${port}`);
});
