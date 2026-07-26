import type { WikiRunEvent } from "@wiki-platform/contracts";
import { PACK_ID, PACK_VERSION } from "@wiki-platform/pack-mcu-dsp";
import type { GitWikiStore, WikiIndex } from "@wiki-platform/pages";
import { type AgentRunner, QueueFullError, SessionBusyError, UserBusyError } from "./agent-host.js";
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
import { logEvent } from "./log.js";
import type { RateLimiter } from "./rate-limit.js";
import { type RunEventBus, SseStream } from "./sse.js";
import type { PlatformStore } from "./store.js";

export interface RouteDeps {
	readonly store: PlatformStore;
	readonly host: AgentRunner;
	readonly bus: RunEventBus;
	readonly wikiStore: GitWikiStore;
	readonly wikiIndex: WikiIndex;
	readonly corpusRevision: string;
	readonly knowledgeSpaceId: string;
	/** Models a user may choose between, platform default first. */
	readonly models: readonly { id: string; label: string }[];
	readonly authMode: "anonymous" | "barbot";
	/** Per-user write-path limits. Absent means unlimited, which only tests use. */
	readonly limits?: { readonly messages: RateLimiter; readonly sessions: RateLimiter };
}

/** The user's saved model, downgraded to the default if the menu changed. */
function resolveModelId(deps: RouteDeps, saved: string | undefined): string {
	const fallback = deps.models[0]?.id ?? "";
	if (!saved) {
		return fallback;
	}
	return deps.models.some((model) => model.id === saved) ? saved : fallback;
}

function enforceRateLimit(limiter: RateLimiter | undefined, userId: string, what: string): void {
	if (limiter && !limiter.tryRemove(userId)) {
		throw new HttpError(429, "RATE_LIMITED", `${what}太频繁了，请稍等片刻再试。`);
	}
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
			runtime: { runningAgents: deps.host.runningCount, capacity: deps.host.capacity, runs: deps.host.metrics },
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
			enforceRateLimit(deps.limits?.sessions, userId, "创建会话");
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
			const messages = await deps.store.listMessages(sessionId);
			const runIds = messages
				.filter((message) => message.role === "assistant" && message.runId)
				.map((message) => message.runId as string);
			const eventsByRun = await deps.store.listRunEventsForRuns(runIds);
			const messagesWithToolEvents = messages.map((message) => {
				if (message.role !== "assistant" || !message.runId) {
					return message;
				}
				const toolEvents = (eventsByRun.get(message.runId) ?? []).filter(isToolRunEvent);
				return toolEvents.length > 0 ? { ...message, toolEvents } : message;
			});
			sendJson(context.response, 200, { session, messages: messagesWithToolEvents });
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
			return postMessage(context, deps, sessionId, userId);
		}

		if (action === "restore" && context.method === "POST") {
			sendJson(context.response, 200, { restored: await deps.store.restoreSession(userId, sessionId) });
			return true;
		}

		if (action === "attachments") {
			return attachmentActions(context, deps, sessionId, userId);
		}

		return false;
	};
}

/** Per-file and per-session caps keep attachments prompt-sized evidence, not a corpus. */
const MAX_ATTACHMENT_BYTES = 128 * 1024;
const MAX_ATTACHMENTS_PER_SESSION = 8;

async function attachmentActions(
	context: ApiRequestContext,
	deps: RouteDeps,
	sessionId: string,
	userId: string,
): Promise<boolean> {
	const attachmentId = context.segments[4];

	if (!attachmentId && context.method === "GET") {
		sendJson(context.response, 200, { attachments: await deps.store.listAttachments(sessionId) });
		return true;
	}

	if (!attachmentId && context.method === "POST") {
		enforceRateLimit(deps.limits?.sessions, userId, "上传附件");
		const body = await readJson(context.request);
		const filename = sanitizeFilename(requireString(body, "filename", 160));
		const content = requireString(body, "content", 400_000);
		if (Buffer.byteLength(content, "utf8") > MAX_ATTACHMENT_BYTES) {
			throw badRequest(`附件太大：单个文件最多 ${MAX_ATTACHMENT_BYTES / 1024} KiB 文本。`);
		}
		const existing = await deps.store.listAttachments(sessionId);
		const replacing = existing.some((attachment) => attachment.filename === filename);
		if (!replacing && existing.length >= MAX_ATTACHMENTS_PER_SESSION) {
			throw badRequest(`每个会话最多 ${MAX_ATTACHMENTS_PER_SESSION} 个附件，请先删除不需要的。`);
		}
		const attachment = await deps.store.saveAttachment(sessionId, filename, content);
		sendJson(context.response, 201, { attachment });
		return true;
	}

	if (attachmentId && context.method === "DELETE") {
		const deleted = await deps.store.deleteAttachment(sessionId, attachmentId);
		sendJson(context.response, deleted ? 200 : 404, { deleted });
		return true;
	}

	return false;
}

/**
 * Keeps the name a plain basename the VFS and shell can handle: path
 * separators and shell-hostile characters become underscores, so `rg` and
 * `cat /uploads/<name>` always work unquoted.
 */
function sanitizeFilename(raw: string): string {
	const base = raw.split(/[/\\]/).pop() ?? "";
	const cleaned = base.replace(/[^\w.\-一-鿿]+/gu, "_").replace(/^\.+/, "");
	if (cleaned.length === 0) {
		throw badRequest("附件文件名无效");
	}
	return cleaned.slice(0, 120);
}

type ToolRunEvent = Extract<WikiRunEvent, { type: "tool_start" | "tool_end" }>;

function isToolRunEvent(event: WikiRunEvent): event is ToolRunEvent {
	return event.type === "tool_start" || event.type === "tool_end";
}

async function postMessage(
	context: ApiRequestContext,
	deps: RouteDeps,
	sessionId: string,
	userId: string,
): Promise<boolean> {
	const body = await readJson(context.request);
	const prompt = requireString(body, "content", 8000);

	enforceRateLimit(deps.limits?.messages, userId, "提问");

	// The quota is checked before admission so a user over budget gets the real
	// reason, not a misleading concurrency refusal.
	const quota = await deps.store.getUserQuota(userId);
	const usage = await deps.store.getUserUsageSince(userId, startOfUtcDayIso());
	if (usage.tokens >= quota.dailyTokenLimit || usage.costUsd >= quota.dailyCostLimitUsd) {
		throw new HttpError(429, "QUOTA_EXCEEDED", "今天的问答额度已用完，明天再来，或联系管理员提升配额。");
	}

	try {
		deps.host.admit({ sessionId, userId, userConcurrentLimit: quota.concurrentTurnLimit });
	} catch (error) {
		if (error instanceof SessionBusyError) {
			throw new HttpError(409, "SESSION_BUSY", error.message);
		}
		if (error instanceof UserBusyError) {
			throw new HttpError(429, "USER_BUSY", error.message);
		}
		if (error instanceof QueueFullError) {
			throw new HttpError(503, "QUEUE_FULL", error.message);
		}
		throw error;
	}

	const settings = await deps.store.getUserSettings(userId);
	const modelId = resolveModelId(deps, settings.modelId);

	const userMessageId = await deps.store.appendMessage(sessionId, "user", prompt);
	const runId = await deps.store.createRun({
		sessionId,
		userMessageId,
		corpusRevision: deps.corpusRevision,
		packVersion: PACK_VERSION,
	});

	// The turn runs after the response. The browser follows it over SSE, which is
	// what keeps a 120-second answer from being a 120-second HTTP request. The
	// host handles run failures itself; this catch only sees a crash in that
	// handling, which must be visible in the log rather than swallowed.
	void deps.host.run({ runId, sessionId, userId, userMessageId, prompt, modelId }).catch((error) => {
		logEvent("run_crashed", { runId, sessionId, message: error instanceof Error ? error.message : String(error) });
	});

	sendJson(context.response, 202, { runId, userMessageId, eventsUrl: `/api/runs/${runId}/events` });
	return true;
}

/** The quota day boundary: midnight UTC, matching the ISO timestamps on runs. */
function startOfUtcDayIso(now = new Date()): string {
	return `${now.toISOString().slice(0, 10)}T00:00:00.000Z`;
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
			await streamRunEvents(context, deps, run);
			return true;
		}

		if (action === "abort" && context.method === "POST") {
			sendJson(context.response, 200, { aborted: await deps.host.abort(runId) });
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

async function streamRunEvents(
	context: ApiRequestContext,
	deps: RouteDeps,
	run: { id: string; status: string },
): Promise<void> {
	const lastEventId =
		context.request.headers["last-event-id"] ?? context.url.searchParams.get("lastEventId") ?? undefined;
	const replay = await deps.store.listRunEvents(run.id);

	const stream = new SseStream({ response: context.response, lastEventIdHeader: lastEventId, replay });
	const unsubscribe = deps.bus.subscribe(run.id, (event) => {
		stream.write(event);
		if (event.type === "run_end") {
			stream.close();
		}
	});

	// A run that already finished has nothing more to send; the replay above was
	// the whole story. The status check is the safety net for a log that lost its
	// terminal event (e.g. a crash before reconciliation could write it): holding
	// the stream open for such a run would hang the client forever.
	const runIsLive = run.status === "queued" || run.status === "running";
	if (replay.some((event) => event.type === "run_end") || !runIsLive) {
		unsubscribe();
		stream.close();
		return;
	}

	context.response.on("close", unsubscribe);
}

// -- settings -----------------------------------------------------------------

export function settingsRoutes(deps: RouteDeps) {
	return async (context: ApiRequestContext): Promise<boolean> => {
		if (context.segments.join("/") !== "api/settings") {
			return false;
		}
		const userId = requireUser(context);

		if (context.method === "GET") {
			sendJson(context.response, 200, await settingsView(deps, userId));
			return true;
		}

		if (context.method === "PUT") {
			const body = await readJson(context.request);
			const modelId = requireString(body, "modelId", 200);
			if (!deps.models.some((model) => model.id === modelId)) {
				throw badRequest(`"${modelId}" 不在可选模型列表里`);
			}
			await deps.store.saveUserSettings(userId, { modelId });
			sendJson(context.response, 200, await settingsView(deps, userId));
			return true;
		}

		return false;
	};
}

async function settingsView(deps: RouteDeps, userId: string) {
	const [settings, quota, usage] = await Promise.all([
		deps.store.getUserSettings(userId),
		deps.store.getUserQuota(userId),
		deps.store.getUserUsageSince(userId, startOfUtcDayIso()),
	]);
	return {
		account: { userId, authMode: deps.authMode },
		models: {
			available: deps.models,
			selected: resolveModelId(deps, settings.modelId),
			defaultId: deps.models[0]?.id ?? "",
		},
		quota,
		usageToday: usage,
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
	return [healthRoute(deps), sessionRoutes(deps), runRoutes(deps), settingsRoutes(deps), wikiRoutes(deps)];
}
