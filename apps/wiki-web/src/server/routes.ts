import { describeLocator, MAX_EVIDENCE_LINES } from "@wiki-platform/contracts";
import { PACK_ID, PACK_VERSION } from "@wiki-platform/pack-mcu-dsp";
import type { GitWikiStore, WikiIndex } from "@wiki-platform/pages";
import type { RetrievalClient } from "@wiki-platform/retrieval-client";
import { type AgentRunner, QueueFullError, SessionBusyError } from "./agent-host.js";
import {
	type ApiRequestContext,
	badRequest,
	forbidden,
	HttpError,
	notFoundError,
	optionalString,
	readJson,
	requireString,
	sendJson,
} from "./http.js";
import { type RunEventBus, SseStream } from "./sse.js";
import type { PlatformStore } from "./store.js";

export interface RouteDeps {
	readonly store: PlatformStore;
	readonly host: AgentRunner;
	readonly bus: RunEventBus;
	readonly wikiStore: GitWikiStore;
	readonly wikiIndex: WikiIndex;
	readonly retrieval: RetrievalClient;
	readonly corpusRevision: string;
	readonly knowledgeSpaceId: string;
}

function requireUser(context: ApiRequestContext): string {
	if (!context.userId) {
		throw forbidden("No authenticated user on this request");
	}
	return context.userId;
}

// -- health -------------------------------------------------------------------

export function healthRoute(deps: RouteDeps) {
	return async (context: ApiRequestContext): Promise<boolean> => {
		if (context.method !== "GET" || context.segments.join("/") !== "api/health") {
			return false;
		}
		sendJson(context.response, 200, {
			ok: true,
			corpusRevision: deps.corpusRevision,
			domainPack: { id: PACK_ID, version: PACK_VERSION },
			wiki: { revision: deps.wikiIndex.revision, sections: deps.wikiIndex.sectionCount },
			runtime: { runningAgents: deps.host.runningCount, capacity: deps.host.capacity },
		});
		return true;
	};
}

// -- sessions -----------------------------------------------------------------

export function sessionRoutes(deps: RouteDeps) {
	return async (context: ApiRequestContext): Promise<boolean> => {
		const [api, resource, sessionId, action] = context.segments;
		if (api !== "api" || resource !== "sessions") {
			return false;
		}
		const userId = requireUser(context);

		if (!sessionId && context.method === "GET") {
			sendJson(context.response, 200, { sessions: await deps.store.listSessions(userId) });
			return true;
		}

		if (!sessionId && context.method === "POST") {
			const body = await readJson(context.request);
			const session = await deps.store.createSession({
				userId,
				title: optionalString(body, "title", 200) ?? "新会话",
				corpusRevision: deps.corpusRevision,
				packId: PACK_ID,
				packVersion: PACK_VERSION,
			});
			sendJson(context.response, 201, { session });
			return true;
		}

		if (!sessionId) {
			return false;
		}

		const session = await deps.store.getSession(userId, sessionId);
		if (!session) {
			throw notFoundError("No such session");
		}

		if (!action && context.method === "GET") {
			sendJson(context.response, 200, { session, messages: await deps.store.listMessages(sessionId) });
			return true;
		}

		if (!action && context.method === "DELETE") {
			// Immediate deletion is opt-in; the default keeps a seven-day recovery
			// window, because a session is long-lived work and a misclick is common.
			const immediate = context.url.searchParams.get("immediate") === "true";
			const deleted = await deps.store.deleteSession(userId, sessionId, immediate);
			sendJson(context.response, deleted ? 200 : 404, { deleted, immediate });
			return true;
		}

		if (action === "messages" && context.method === "POST") {
			// Ownership was already established by the getSession above.
			return postMessage(context, deps, sessionId);
		}

		if (action === "restore" && context.method === "POST") {
			sendJson(context.response, 200, { restored: await deps.store.restoreSession(userId, sessionId) });
			return true;
		}

		return false;
	};
}

async function postMessage(context: ApiRequestContext, deps: RouteDeps, sessionId: string): Promise<boolean> {
	const body = await readJson(context.request);
	const prompt = requireString(body, "content", 8000);

	try {
		deps.host.admit(sessionId);
	} catch (error) {
		if (error instanceof SessionBusyError) {
			throw new HttpError(409, "SESSION_BUSY", error.message);
		}
		if (error instanceof QueueFullError) {
			throw new HttpError(503, "QUEUE_FULL", error.message);
		}
		throw error;
	}

	const userMessageId = await deps.store.appendMessage(sessionId, "user", prompt);
	const runId = await deps.store.createRun({
		sessionId,
		userMessageId,
		corpusRevision: deps.corpusRevision,
		packVersion: PACK_VERSION,
	});

	// The turn runs after the response. The browser follows it over SSE, which is
	// what keeps a 120-second answer from being a 120-second HTTP request.
	void deps.host.run({ runId, sessionId, prompt }).catch(() => undefined);

	sendJson(context.response, 202, { runId, userMessageId, eventsUrl: `/api/runs/${runId}/events` });
	return true;
}

// -- runs ---------------------------------------------------------------------

export function runRoutes(deps: RouteDeps) {
	return async (context: ApiRequestContext): Promise<boolean> => {
		const [api, resource, runId, action] = context.segments;
		if (api !== "api" || resource !== "runs" || !runId) {
			return false;
		}
		const userId = requireUser(context);
		const run = await deps.store.findRun(userId, runId);
		if (!run) {
			throw notFoundError("No such run");
		}

		if (action === "events" && context.method === "GET") {
			await streamRunEvents(context, deps, runId);
			return true;
		}

		if (action === "abort" && context.method === "POST") {
			sendJson(context.response, 200, { aborted: await deps.host.abort(runId) });
			return true;
		}

		if (action === "citations" && context.method === "GET") {
			sendJson(context.response, 200, { citations: await deps.store.listRunCitations(runId) });
			return true;
		}

		if (action === "feedback" && context.method === "POST") {
			const body = await readJson(context.request);
			const rating = requireString(body, "rating", 32);
			if (rating !== "helpful" && rating !== "not_helpful" && rating !== "problem_report") {
				throw badRequest('"rating" must be helpful, not_helpful or problem_report');
			}
			await deps.store.recordFeedback(userId, runId, rating, optionalString(body, "comment", 4000) ?? "");
			sendJson(context.response, 201, { recorded: true });
			return true;
		}

		return false;
	};
}

async function streamRunEvents(context: ApiRequestContext, deps: RouteDeps, runId: string): Promise<void> {
	const lastEventId =
		context.request.headers["last-event-id"] ?? context.url.searchParams.get("lastEventId") ?? undefined;
	const replay = await deps.store.listRunEvents(runId);

	const stream = new SseStream({ response: context.response, lastEventIdHeader: lastEventId, replay });
	const unsubscribe = deps.bus.subscribe(runId, (event) => {
		stream.write(event);
		if (event.type === "run_end") {
			stream.close();
		}
	});

	// A run that already finished has nothing more to send; the replay above was
	// the whole story.
	if (replay.some((event) => event.type === "run_end")) {
		unsubscribe();
		stream.close();
		return;
	}

	context.response.on("close", unsubscribe);
}

// -- citations ----------------------------------------------------------------

export function citationRoutes(deps: RouteDeps) {
	return async (context: ApiRequestContext): Promise<boolean> => {
		const [api, resource, citationId, action] = context.segments;
		if (api !== "api" || resource !== "citations" || !citationId || context.method !== "GET") {
			return false;
		}
		const userId = requireUser(context);
		const citation = await deps.store.getCitation(userId, citationId);
		if (!citation) {
			throw notFoundError("No such citation");
		}

		if (!action) {
			sendJson(context.response, 200, { citation });
			return true;
		}

		if (action !== "excerpt") {
			return false;
		}

		// Expanding a citation re-reads the source through the Retrieval Service
		// rather than serving the stored excerpt, so the user sees the file as it is
		// now — and a source that changed since the answer fails loudly instead of
		// showing text that no longer exists at that revision.
		if (citation.locator.kind !== "lines") {
			throw badRequest("Only line-addressed citations can be expanded");
		}
		const requested = Number.parseInt(context.url.searchParams.get("context") ?? "20", 10);
		const padding = Number.isInteger(requested) ? Math.max(0, Math.min(requested, 80)) : 20;
		const startLine = Math.max(1, citation.locator.startLine - padding);
		const endLine = Math.min(citation.locator.endLine + padding, startLine + MAX_EVIDENCE_LINES - 1);

		const read = await deps.retrieval.read({ path: citation.relativePath, startLine, endLine });
		sendJson(context.response, 200, {
			citation,
			locatorLabel: describeLocator(citation.locator),
			excerpt: { ...read, matchesStoredHash: read.content_sha256 === citation.contentHash },
		});
		return true;
	};
}

// -- wiki ---------------------------------------------------------------------

export function wikiRoutes(deps: RouteDeps) {
	return async (context: ApiRequestContext): Promise<boolean> => {
		const [api, resource, ...rest] = context.segments;
		if (api !== "api" || resource !== "wiki" || context.method !== "GET") {
			return false;
		}
		requireUser(context);

		if (rest.length === 0) {
			const pageIds = await deps.wikiStore.listPageIds();
			const revision = await deps.wikiStore.currentRevision();
			sendJson(context.response, 200, { revision, pageIds });
			return true;
		}

		if (rest[0] === "search") {
			const query = context.url.searchParams.get("q") ?? "";
			const limit = Number.parseInt(context.url.searchParams.get("limit") ?? "10", 10);
			sendJson(context.response, 200, { hits: deps.wikiIndex.search(query, Number.isInteger(limit) ? limit : 10) });
			return true;
		}

		if (rest[0] === "pages" && rest.length > 1) {
			const pageId = rest.slice(1).map(decodeURIComponent).join("/");
			const revision = context.url.searchParams.get("revision") ?? undefined;
			const page = await deps.wikiStore.readPage(pageId, revision);
			sendJson(context.response, 200, { page });
			return true;
		}

		return false;
	};
}

export function allRoutes(deps: RouteDeps) {
	return [healthRoute(deps), sessionRoutes(deps), runRoutes(deps), citationRoutes(deps), wikiRoutes(deps)];
}
