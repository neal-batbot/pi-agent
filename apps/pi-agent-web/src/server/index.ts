import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createPiAgentRuntime } from "../sessiond/pi-runtime.js";
import { SessionDaemon } from "../sessiond/session-daemon.js";
import type {
	ExtensionUiRequestKind,
	PackageActionResult,
	Project,
	SessionSummary,
	Workspace,
} from "../shared/types.js";
import { ArchiveStore } from "./archive-store.js";
import { ExtensionUiRequestRegistry } from "./extension-ui-requests.js";
import { getWorkspaceGitDiff } from "./git-diff.js";
import { getWorkspaceGitStatus } from "./git-status.js";
import { listModelSummaries } from "./model-catalog.js";
import { PackageAuditStore } from "./package-audit-store.js";
import {
	fetchPackageCatalog,
	getGlobalPiSettingsFile,
	getProjectPiSettingsFile,
	installPackage,
	listInstalledPackages,
	removePackage,
	resolveRuntimeResources,
	setPackageEnabled,
	updatePackage,
} from "./package-market.js";
import { getArchivedSessionsFile, getDataDir, getPackageAuditFile, getProjectsFile } from "./paths.js";
import { loadPluginManifests } from "./plugin-manifest.js";
import { ProjectStore } from "./project-store.js";
import { readSessionHistory } from "./session-history.js";
import { createSessionSummary } from "./session-service.js";
import { listSessionSummaries } from "./session-summaries.js";
import { acceptWebSocket } from "./websocket.js";
import { discoverWorkspaces } from "./workspace-discovery.js";
import { listWorkspaceFiles } from "./workspace-files.js";

const port = Number(process.env.PI_AGENT_WEB_PORT || process.env.PORT || 8504);
const host = process.env.PI_AGENT_WEB_HOST || "127.0.0.1";
const projectStore = new ProjectStore(getProjectsFile());
const archiveStore = new ArchiveStore(getArchivedSessionsFile());
const packageAuditStore = new PackageAuditStore(getPackageAuditFile());
const daemon = new SessionDaemon(createPiAgentRuntime);
const extensionUiRequests = new ExtensionUiRequestRegistry();
const clientDistDir = resolve(fileURLToPath(new URL("../../dist/client", import.meta.url)));

function sendJson(response: ServerResponse, status: number, body: unknown): void {
	response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
	response.end(JSON.stringify(body));
}

async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
	const chunks: Buffer[] = [];
	for await (const chunk of request) {
		chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
	}
	if (chunks.length === 0) return {};
	return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
}

function notFound(response: ServerResponse): void {
	sendJson(response, 404, { error: "Not found" });
}

async function listAllWorkspaces(): Promise<Workspace[]> {
	const projects = await projectStore.list();
	const nested = await Promise.all(projects.map((project) => discoverWorkspaces(project)));
	return nested.flat();
}

async function findProject(projectId: string): Promise<Project | undefined> {
	return (await projectStore.list()).find((project) => project.id === projectId);
}

async function findWorkspace(workspaceId: string): Promise<Workspace | undefined> {
	return (await listAllWorkspaces()).find((workspace) => workspace.id === workspaceId);
}

async function findSession(sessionId: string): Promise<{ session: SessionSummary; workspace: Workspace } | undefined> {
	const archived = await archiveStore.list();
	for (const workspace of await listAllWorkspaces()) {
		const sessions = await listSessionSummaries(workspace, undefined, archived, (id) => daemon.getStatus(id));
		const session = sessions.find((candidate) => candidate.id === sessionId);
		if (session) {
			return { session, workspace };
		}
	}
	return undefined;
}

async function findSessionInWorkspace(
	workspace: Workspace,
	sessionId: string,
): Promise<{ session: SessionSummary; workspace: Workspace } | undefined> {
	const archived = await archiveStore.list();
	const sessions = await listSessionSummaries(workspace, undefined, archived, (id) => daemon.getStatus(id));
	const session = sessions.find((candidate) => candidate.id === sessionId);
	return session ? { session, workspace } : undefined;
}

function decodePathSegment(value: string | undefined): string | undefined {
	return value ? decodeURIComponent(value) : undefined;
}

function createPackageAuditEvent(result: Partial<PackageActionResult>, workspaceId: string | undefined) {
	const action = result.action || "update";
	const source = result.source || "runtime resources";
	return {
		id: `package-${Date.now()}-${Math.random().toString(36).slice(2)}`,
		type: "package" as const,
		title: `${action} ${source}`,
		detail: [workspaceId && `workspace:${workspaceId}`, ...(result.events || [])].filter(Boolean).join(" | "),
		createdAt: new Date().toISOString(),
	};
}

function isExtensionUiRequestKind(value: unknown): value is ExtensionUiRequestKind {
	return value === "select" || value === "confirm" || value === "input" || value === "notify" || value === "status";
}

async function handleApi(request: IncomingMessage, response: ServerResponse, url: URL): Promise<void> {
	const segments = url.pathname.split("/").filter(Boolean);
	const method = request.method || "GET";

	if (method === "GET" && url.pathname === "/api/projects") {
		sendJson(response, 200, { projects: await projectStore.list() });
		return;
	}
	if (method === "GET" && url.pathname === "/api/models") {
		sendJson(response, 200, { models: listModelSummaries() });
		return;
	}
	if (method === "GET" && url.pathname === "/api/packages/catalog") {
		sendJson(response, 200, {
			packages: await fetchPackageCatalog({
				query: url.searchParams.get("query") || undefined,
				type: (url.searchParams.get("type") || undefined) as never,
				page: Number(url.searchParams.get("page") || "1"),
			}),
		});
		return;
	}
	if (method === "GET" && url.pathname === "/api/packages/installed") {
		const scope = url.searchParams.get("scope") === "global" ? "global" : "project";
		const workspaceId = url.searchParams.get("workspaceId") || undefined;
		const workspace = workspaceId ? await findWorkspace(workspaceId) : undefined;
		sendJson(response, 200, {
			packages: await listInstalledPackages(scope, workspace?.path),
		});
		return;
	}
	if (method === "GET" && url.pathname === "/api/runtime/resources") {
		const workspaceId = url.searchParams.get("workspaceId") || undefined;
		const workspace = workspaceId ? await findWorkspace(workspaceId) : undefined;
		sendJson(response, 200, { resources: await resolveRuntimeResources(workspace?.path) });
		return;
	}
	if (method === "POST" && url.pathname === "/api/packages/install") {
		const body = await readJson(request);
		const scope = body.scope === "global" ? "global" : "project";
		const workspace = typeof body.workspaceId === "string" ? await findWorkspace(body.workspaceId) : undefined;
		const result = await installPackage({
			source: String(body.source || ""),
			scope,
			workspacePath: workspace?.path,
		});
		await packageAuditStore.append(createPackageAuditEvent(result, workspace?.id));
		sendJson(response, 200, result);
		return;
	}
	if (method === "POST" && (url.pathname === "/api/packages/enable" || url.pathname === "/api/packages/disable")) {
		const body = await readJson(request);
		const scope = body.scope === "global" ? "global" : "project";
		const workspace = typeof body.workspaceId === "string" ? await findWorkspace(body.workspaceId) : undefined;
		const settingsFile =
			scope === "global" ? getGlobalPiSettingsFile() : workspace && getProjectPiSettingsFile(workspace.path);
		if (!settingsFile) return notFound(response);
		sendJson(response, 200, {
			packages: await setPackageEnabled(
				settingsFile,
				String(body.source || ""),
				scope,
				url.pathname.endsWith("/enable"),
			),
		});
		return;
	}
	if (method === "POST" && url.pathname === "/api/packages/remove") {
		const body = await readJson(request);
		const scope = body.scope === "global" ? "global" : "project";
		const workspace = typeof body.workspaceId === "string" ? await findWorkspace(body.workspaceId) : undefined;
		const result = await removePackage({
			source: String(body.source || ""),
			scope,
			workspacePath: workspace?.path,
		});
		await packageAuditStore.append(createPackageAuditEvent(result, workspace?.id));
		sendJson(response, 200, {
			result,
		});
		return;
	}
	if (method === "POST" && url.pathname === "/api/packages/update") {
		const body = await readJson(request);
		const workspace = typeof body.workspaceId === "string" ? await findWorkspace(body.workspaceId) : undefined;
		const result = await updatePackage(workspace?.path, typeof body.source === "string" ? body.source : undefined);
		await packageAuditStore.append(createPackageAuditEvent(result, workspace?.id));
		sendJson(response, 200, {
			result,
		});
		return;
	}
	if (method === "POST" && url.pathname === "/api/packages/reload") {
		const body = await readJson(request);
		const workspace = typeof body.workspaceId === "string" ? await findWorkspace(body.workspaceId) : undefined;
		const events: string[] = [];
		if (typeof body.sessionId === "string" && body.sessionId) {
			await daemon.reload(body.sessionId);
			events.push(`runtime:reload:${body.sessionId}`);
		} else {
			events.push("runtime:reload:no-active-session");
		}
		const result = { action: "reload" as const, events };
		await packageAuditStore.append(createPackageAuditEvent(result, workspace?.id));
		sendJson(response, 200, { result });
		return;
	}
	if (method === "POST" && url.pathname === "/api/projects") {
		const body = await readJson(request);
		sendJson(response, 201, {
			project: await projectStore.create({ name: String(body.name || ""), path: String(body.path || "") }),
		});
		return;
	}
	if (method === "DELETE" && segments[0] === "api" && segments[1] === "projects") {
		const projectId = decodePathSegment(segments[2]);
		if (!projectId) return notFound(response);
		await projectStore.delete(projectId);
		sendJson(response, 200, { ok: true });
		return;
	}
	if (method === "GET" && segments[0] === "api" && segments[1] === "projects" && segments[3] === "workspaces") {
		const projectId = decodePathSegment(segments[2]);
		const project = projectId ? await findProject(projectId) : undefined;
		if (!project) return notFound(response);
		sendJson(response, 200, { workspaces: await discoverWorkspaces(project) });
		return;
	}
	if (segments[0] === "api" && segments[1] === "workspaces") {
		const workspaceId = decodePathSegment(segments[2]);
		const workspace = workspaceId ? await findWorkspace(workspaceId) : undefined;
		if (!workspace) return notFound(response);
		if (segments[3] === "sessions" && segments[4]) {
			const sessionId = decodePathSegment(segments[4]);
			const found = sessionId ? await findSessionInWorkspace(workspace, sessionId) : undefined;
			if (!sessionId || !found) return notFound(response);
			if (method === "GET" && segments[5] === "history") {
				sendJson(response, 200, readSessionHistory(found.session, found.workspace, daemon.getStatus(sessionId)));
				return;
			}
			if (method === "POST" && segments[5] === "prompt") {
				const body = await readJson(request);
				await daemon.enqueuePrompt(found.session, found.workspace, String(body.prompt || ""));
				sendJson(response, 200, { ok: true });
				return;
			}
			if (method === "POST" && segments[5] === "model") {
				const body = await readJson(request);
				await daemon.setModel(sessionId, { provider: String(body.provider || ""), id: String(body.id || "") });
				sendJson(response, 200, { ok: true });
				return;
			}
			if (method === "POST" && segments[5] === "abort") {
				await daemon.abort(sessionId);
				sendJson(response, 200, { ok: true });
				return;
			}
			if (method === "POST" && segments[5] === "stop") {
				await daemon.stop(sessionId);
				sendJson(response, 200, { ok: true });
				return;
			}
			if (method === "POST" && segments[5] === "archive") {
				await archiveStore.archive(sessionId);
				sendJson(response, 200, { ok: true });
				return;
			}
			if (method === "POST" && segments[5] === "restore") {
				await archiveStore.restore(sessionId);
				sendJson(response, 200, { ok: true });
				return;
			}
		}
		if (method === "GET" && segments[3] === "sessions") {
			const archived = await archiveStore.list();
			sendJson(response, 200, {
				sessions: await listSessionSummaries(workspace, undefined, archived, (id) => daemon.getStatus(id)),
			});
			return;
		}
		if (method === "POST" && segments[3] === "sessions") {
			const body = await readJson(request);
			const archived = await archiveStore.list();
			sendJson(response, 201, {
				session: await createSessionSummary(workspace, {
					title: String(body.title || ""),
					archivedSessionIds: archived,
				}),
			});
			return;
		}
		if (method === "GET" && segments[3] === "files") {
			sendJson(response, 200, { files: await listWorkspaceFiles(workspace) });
			return;
		}
		if (method === "GET" && segments[3] === "git-status") {
			sendJson(response, 200, { git: await getWorkspaceGitStatus(workspace) });
			return;
		}
		if (method === "GET" && segments[3] === "git-diff") {
			sendJson(response, 200, { diff: await getWorkspaceGitDiff(workspace) });
			return;
		}
		if (method === "GET" && segments[3] === "activity") {
			sendJson(response, 200, { events: await packageAuditStore.list() });
			return;
		}
	}
	if (segments[0] === "api" && segments[1] === "sessions") {
		const sessionId = decodePathSegment(segments[2]);
		const found = sessionId ? await findSession(sessionId) : undefined;
		if (!sessionId || !found) return notFound(response);
		if (method === "GET" && segments[3] === "history") {
			sendJson(response, 200, readSessionHistory(found.session, found.workspace, daemon.getStatus(sessionId)));
			return;
		}
		if (method === "POST" && segments[3] === "prompt") {
			const body = await readJson(request);
			await daemon.enqueuePrompt(found.session, found.workspace, String(body.prompt || ""));
			sendJson(response, 200, { ok: true });
			return;
		}
		if (method === "POST" && segments[3] === "model") {
			const body = await readJson(request);
			await daemon.setModel(sessionId, { provider: String(body.provider || ""), id: String(body.id || "") });
			sendJson(response, 200, { ok: true });
			return;
		}
		if (method === "POST" && segments[3] === "abort") {
			await daemon.abort(sessionId);
			sendJson(response, 200, { ok: true });
			return;
		}
		if (method === "POST" && segments[3] === "stop") {
			await daemon.stop(sessionId);
			sendJson(response, 200, { ok: true });
			return;
		}
		if (method === "POST" && segments[3] === "archive") {
			await archiveStore.archive(sessionId);
			sendJson(response, 200, { ok: true });
			return;
		}
		if (method === "POST" && segments[3] === "restore") {
			await archiveStore.restore(sessionId);
			sendJson(response, 200, { ok: true });
			return;
		}
		if (method === "POST" && segments[3] === "extension-ui-request") {
			const body = await readJson(request);
			if (!isExtensionUiRequestKind(body.kind)) {
				sendJson(response, 400, { error: "Invalid extension UI request kind" });
				return;
			}
			const extensionUiRequest = extensionUiRequests.create({
				sessionId,
				kind: body.kind,
				payload: body.payload,
				expiresAt:
					typeof body.expiresInMs === "number" && body.expiresInMs > 0 ? Date.now() + body.expiresInMs : undefined,
			});
			daemon.emitExtensionUiRequest(extensionUiRequest);
			sendJson(response, 201, { request: extensionUiRequest });
			return;
		}
	}
	if (method === "GET" && url.pathname === "/api/plugins/manifest") {
		sendJson(response, 200, { plugins: await loadPluginManifests(join(getDataDir(), "plugins")) });
		return;
	}
	if (method === "POST" && segments[0] === "api" && segments[1] === "extension-ui" && segments[3] === "respond") {
		const requestId = decodePathSegment(segments[2]);
		const body = await readJson(request);
		if (!requestId || typeof body.sessionId !== "string") return notFound(response);
		try {
			sendJson(response, 200, {
				response: extensionUiRequests.respond({
					requestId,
					sessionId: body.sessionId,
					value: body.value,
				}),
			});
		} catch (error) {
			sendJson(response, 409, { error: error instanceof Error ? error.message : String(error) });
		}
		return;
	}
	if (method === "POST" && segments[0] === "api" && segments[1] === "plugins" && segments[3] === "actions") {
		const pluginId = decodePathSegment(segments[2]);
		const actionId = decodePathSegment(segments[4]);
		if (!pluginId || !actionId) return notFound(response);
		const plugins = await loadPluginManifests(join(getDataDir(), "plugins"));
		const plugin = plugins.find((candidate) => candidate.id === pluginId);
		const action = plugin?.actions.find(
			(candidate) => candidate.id === actionId && candidate.trustLevel === "trusted",
		);
		if (!plugin || !action) return notFound(response);
		sendJson(response, 501, {
			error: "Plugin action execution is not implemented",
			pluginId,
			actionId,
		});
		return;
	}
	notFound(response);
}

async function serveStatic(response: ServerResponse, url: URL): Promise<void> {
	const relativePath = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
	const filePath = resolve(clientDistDir, relativePath);
	if (!filePath.startsWith(clientDistDir) || !existsSync(filePath)) {
		notFound(response);
		return;
	}
	const mime =
		extname(filePath) === ".js" ? "text/javascript" : extname(filePath) === ".css" ? "text/css" : "text/html";
	response.writeHead(200, { "content-type": `${mime}; charset=utf-8` });
	response.end(await readFile(filePath));
}

const server = createServer((request, response) => {
	const url = new URL(request.url || "/", `http://${request.headers.host || `${host}:${port}`}`);
	void (url.pathname.startsWith("/api/") ? handleApi(request, response, url) : serveStatic(response, url)).catch(
		(error) => {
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
