import { join } from "node:path";
import type { SessionDaemon } from "../../sessiond/session-daemon.js";
import type { ExtensionUiRequestKind } from "../../shared/types.js";
import type { ExtensionUiRequestRegistry } from "../extension-ui-requests.js";
import { type ApiRequestContext, decodePathSegment, notFound, readJson, sendJson } from "../http.js";
import { getDataDir } from "../paths.js";
import { executeTrustedPromptPluginAction } from "../plugin-action-service.js";
import { loadPluginManifestResponse, loadPluginManifests } from "../plugin-manifest.js";
import { viewTrustedPluginPanel } from "../plugin-panel-service.js";
import type { SessionMetadataStore } from "../session-metadata-store.js";
import type { WorkbenchEventStore } from "../workbench-event-store.js";
import type { SessionLookup } from "./sessions.js";

interface PluginRouteDependencies {
	daemon: SessionDaemon;
	extensionUiRequests: ExtensionUiRequestRegistry;
	sessionLookup: SessionLookup;
	sessionMetadataStore: SessionMetadataStore;
	workbenchEventStore: WorkbenchEventStore;
}

function isExtensionUiRequestKind(value: unknown): value is ExtensionUiRequestKind {
	return value === "select" || value === "confirm" || value === "input" || value === "notify" || value === "status";
}

export async function handlePluginRoutes(
	{ request, response, url, segments, method }: ApiRequestContext,
	{ daemon, extensionUiRequests, sessionLookup, sessionMetadataStore, workbenchEventStore }: PluginRouteDependencies,
): Promise<boolean> {
	if (method === "GET" && url.pathname === "/api/plugins/manifest") {
		sendJson(response, 200, await loadPluginManifestResponse(join(getDataDir(), "plugins")));
		return true;
	}
	if (method === "POST" && segments[0] === "api" && segments[1] === "plugins" && segments[3] === "panels") {
		const pluginId = decodePathSegment(segments[2]);
		const panelId = decodePathSegment(segments[4]);
		if (!pluginId || !panelId) {
			notFound(response);
			return true;
		}
		const plugins = await loadPluginManifests(join(getDataDir(), "plugins"));
		const body = await readJson(request);
		const result = await viewTrustedPluginPanel({ pluginId, panelId, plugins, body, workbenchEventStore });
		if (result.status === "not-found") {
			notFound(response);
			return true;
		}
		if (result.status === "invalid") {
			sendJson(response, 400, { error: result.error, pluginId: result.pluginId, panelId: result.panelId });
			return true;
		}
		sendJson(response, 200, { panel: result.panel });
		return true;
	}
	if (method === "POST" && segments[0] === "api" && segments[1] === "extension-ui" && segments[3] === "respond") {
		const requestId = decodePathSegment(segments[2]);
		const body = await readJson(request);
		if (!requestId || typeof body.sessionId !== "string") {
			notFound(response);
			return true;
		}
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
		return true;
	}
	if (
		method === "POST" &&
		segments[0] === "api" &&
		segments[1] === "sessions" &&
		segments[3] === "extension-ui-request"
	) {
		const sessionId = decodePathSegment(segments[2]);
		const found = sessionId ? await sessionLookup.findSession(sessionId) : undefined;
		if (!sessionId || !found) {
			notFound(response);
			return true;
		}
		const body = await readJson(request);
		if (!isExtensionUiRequestKind(body.kind)) {
			sendJson(response, 400, { error: "Invalid extension UI request kind" });
			return true;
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
		return true;
	}
	if (method === "POST" && segments[0] === "api" && segments[1] === "plugins" && segments[3] === "actions") {
		const pluginId = decodePathSegment(segments[2]);
		const actionId = decodePathSegment(segments[4]);
		if (!pluginId || !actionId) {
			notFound(response);
			return true;
		}
		const plugins = await loadPluginManifests(join(getDataDir(), "plugins"));
		const plugin = plugins.find((candidate) => candidate.id === pluginId);
		const action = plugin?.actions.find(
			(candidate) => candidate.id === actionId && candidate.trustLevel === "trusted",
		);
		if (!plugin || !action) {
			notFound(response);
			return true;
		}
		if (!action.prompt) {
			sendJson(response, 400, { error: "Plugin action has no executable prompt", pluginId, actionId });
			return true;
		}
		if (!action.permissions.includes("runSessionPrompt")) {
			sendJson(response, 403, { error: "Plugin action is missing runSessionPrompt permission", pluginId, actionId });
			return true;
		}
		const body = await readJson(request);
		if (body.trustAccepted !== true) {
			sendJson(response, 409, {
				error: "Plugin action execution requires explicit trustAccepted confirmation",
				pluginId,
				actionId,
			});
			return true;
		}
		if (action.placement !== "session" || typeof body.sessionId !== "string") {
			sendJson(response, 400, { error: "Prompt plugin actions require an active sessionId", pluginId, actionId });
			return true;
		}
		const result = await executeTrustedPromptPluginAction({
			action,
			actionId,
			daemon,
			pluginId,
			sessionId: body.sessionId,
			sessionLookup,
			sessionMetadataStore,
			workbenchEventStore,
		});
		if (result.status === "not-found") {
			notFound(response);
			return true;
		}
		if (result.status === "failed") {
			sendJson(response, 500, {
				error: result.error,
				pluginId: result.pluginId,
				actionId: result.actionId,
				sessionId: result.sessionId,
			});
			return true;
		}
		sendJson(response, 202, { ok: true, pluginId, actionId, sessionId: result.sessionId });
		return true;
	}
	return false;
}
