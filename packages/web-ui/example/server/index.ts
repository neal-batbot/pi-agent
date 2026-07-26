/**
 * Local BFF for Dify: hides API key, filters noisy SSE events, strips thinking tags,
 * and applies soft timeout messaging + optional /messages fallback.
 */
import "dotenv/config";

import http from "node:http";
import { URL } from "node:url";

const PORT = Number(process.env.PORT || 3001);
const DIFY_BASE_URL = (process.env.DIFY_BASE_URL || "http://156.224.28.114/v1").replace(/\/+$/, "");
const DIFY_API_KEY = process.env.DIFY_API_KEY || "";
const DIFY_DEFAULT_MODEL = process.env.DIFY_DEFAULT_MODEL || "mcuAgent_v2";
const DIFY_DEFAULT_MODE = process.env.DIFY_DEFAULT_MODE || "chat";
const BARBOT_BASE_URL = (process.env.BARBOT_BASE_URL || "http://localhost:3000").replace(/\/+$/, "");
const BARBOT_AUDIENCE = process.env.BARBOT_WEB_AUDIENCE || "vector-web-ui";
const BARBOT_USAGE_TOKEN = process.env.BARBOT_USAGE_TOKEN || process.env.BARBOT_API_KEY || "";
const BARBOT_USAGE_PRODUCT = process.env.BARBOT_USAGE_PRODUCT || "pi-web-ui";
const BARBOT_USAGE_APP_ID = process.env.BARBOT_USAGE_APP_ID || "pi-web-ui";
const BARBOT_USAGE_MODEL = process.env.BARBOT_USAGE_MODEL || "mcuAgent_v2";
const BARBOT_USAGE_PROVIDER = process.env.BARBOT_USAGE_PROVIDER || "dify";
const OPENAI_COMPAT_BASE_URL = (
	process.env.BARBOT_OPENAI_BASE_URL ||
	process.env.NEXTOPENAI_BASE_URL ||
	process.env.OPENAI_BASE_URL ||
	"https://harveycodeai.com/v1"
).replace(/\/+$/, "");
const OPENAI_COMPAT_API_KEY =
	process.env.BARBOT_OPENAI_API_KEY ||
	process.env.NEXTOPENAI_API_KEY ||
	process.env.OPENAI_API_KEY ||
	process.env.BARBOT_API_KEY ||
	"";
const OPENAI_COMPAT_PROVIDER = process.env.NEXTOPENAI_PROVIDER || "barbot-harvey";
const OPENAI_COMPAT_MODELS = (
	process.env.BARBOT_OPENAI_MODELS ||
	process.env.NEXTOPENAI_MODELS ||
	process.env.OPENAI_MODEL ||
	"gpt-5.3-codex,gpt-5.2,gpt-5.4"
)
	.split(",")
	.map((model) => model.trim())
	.filter(Boolean);

const DROP_EVENTS = new Set(["ping", "agent_log", "tts_message", "tts_message_end"]);

function normalizeEnvKey(value: string) {
	return value.replace(/[^a-zA-Z0-9]/g, "_").toUpperCase();
}

function parseDifyApiKeyMap(): Record<string, string> {
	const raw = process.env.DIFY_API_KEYS_JSON || process.env.DIFY_MODEL_API_KEYS || "";
	if (!raw.trim()) return {};

	if (raw.trim().startsWith("{")) {
		try {
			const parsed = JSON.parse(raw) as Record<string, unknown>;
			return Object.fromEntries(
				Object.entries(parsed)
					.map(([model, key]) => [model.trim(), typeof key === "string" ? key.trim() : ""])
					.filter(([model, key]) => model && key),
			);
		} catch (error) {
			console.warn("Failed to parse DIFY_API_KEYS_JSON:", error);
			return {};
		}
	}

	return Object.fromEntries(
		raw
			.split(",")
			.map((entry) => entry.trim())
			.filter(Boolean)
			.map((entry) => {
				const separator = entry.indexOf(":");
				if (separator === -1) return ["", ""];
				return [entry.slice(0, separator).trim(), entry.slice(separator + 1).trim()];
			})
			.filter(([model, key]) => model && key),
	);
}

const DIFY_API_KEYS_BY_MODEL = parseDifyApiKeyMap();

function resolveDifyModelId(value: unknown) {
	return typeof value === "string" && value.trim() ? value.trim() : DIFY_DEFAULT_MODEL;
}

function resolveDifyApiMode(modelId?: string) {
	const model = resolveDifyModelId(modelId);
	const mode =
		process.env[`DIFY_API_MODE_${normalizeEnvKey(model)}`] || (model === DIFY_DEFAULT_MODEL ? DIFY_DEFAULT_MODE : "");
	return mode === "workflow" ? "workflow" : "chat";
}

function resolveDifyApiKey(modelId?: string) {
	const model = resolveDifyModelId(modelId);
	return (
		DIFY_API_KEYS_BY_MODEL[model] ||
		process.env[`DIFY_API_KEY_${normalizeEnvKey(model)}`] ||
		(model === DIFY_DEFAULT_MODEL ? DIFY_API_KEY : "") ||
		DIFY_API_KEY
	);
}

function extractWorkflowOutputText(payload: DifyEventPayload): string {
	const data = payload.data as Record<string, unknown> | undefined;
	const outputs = data?.outputs;
	if (typeof outputs === "string") return outputs.trim();
	if (!outputs || typeof outputs !== "object") return "";

	const outputMap = outputs as Record<string, unknown>;
	for (const key of ["answer", "output", "text", "result", "response", "content"]) {
		const value = outputMap[key];
		if (typeof value === "string" && value.trim()) return value.trim();
		if (Array.isArray(value) && value.length > 0) return formatWorkflowArrayOutput(value);
	}

	try {
		return JSON.stringify(outputMap, null, 2);
	} catch {
		return "";
	}
}

function formatWorkflowArrayOutput(value: unknown[]) {
	const lines = value
		.map((item, index) => {
			if (typeof item === "string") return item.trim();
			if (!item || typeof item !== "object") return "";
			const data = item as Record<string, unknown>;
			const content =
				typeof data.content === "string"
					? data.content
					: typeof data.text === "string"
						? data.text
						: typeof data.segment === "string"
							? data.segment
							: "";
			const title =
				typeof data.title === "string"
					? data.title
					: typeof data.document_name === "string"
						? data.document_name
						: typeof data.dataset_name === "string"
							? data.dataset_name
							: `Result ${index + 1}`;
			const score = typeof data.score === "number" ? ` (${data.score.toFixed(3)})` : "";
			return content
				? `### ${title}${score}\n\n${content}`
				: `### ${title}${score}\n\n${JSON.stringify(data, null, 2)}`;
		})
		.filter(Boolean);
	return lines.join("\n\n---\n\n").trim();
}

function extractPartNumberFromQuery(query: string) {
	const patterns = [/\b[A-Z]{1,6}\d{2,}[A-Z0-9_-]*\b/i, /\b\d{2,}[A-Z][A-Z0-9_-]*\b/i];
	for (const pattern of patterns) {
		const match = query.match(pattern);
		if (match?.[0]) return match[0];
	}
	return "";
}

/** Set `DIFY_FORWARD_AGENT_THOUGHT=0` or `false` to disable agent_thought forwarding. */
const FORWARD_AGENT_THOUGHT =
	process.env.DIFY_FORWARD_AGENT_THOUGHT !== "0" && process.env.DIFY_FORWARD_AGENT_THOUGHT !== "false";

const MAX_AGENT_THOUGHT_CHARS = 720;
const MAX_AGENT_THOUGHT_EVENTS_PER_STREAM = 64;

const FIRST_MESSAGE_HINT_MS = 60_000;
const STREAM_HARD_LIMIT_MS = 600_000;

function corsHeaders(req: http.IncomingMessage): Record<string, string> {
	const origin = req.headers.origin;
	let allow = "http://localhost:5174";
	if (typeof origin === "string" && /^https?:\/\/localhost(?::\d+)?$/.test(origin)) {
		allow = origin;
	}
	return {
		"Access-Control-Allow-Origin": allow,
		"Access-Control-Allow-Methods": "GET, POST, OPTIONS",
		"Access-Control-Allow-Headers": "Content-Type, Authorization",
	};
}

function sendJson(req: http.IncomingMessage, res: http.ServerResponse, status: number, body: unknown) {
	const headers: Record<string, string> = {
		"Content-Type": "application/json; charset=utf-8",
		...corsHeaders(req),
	};
	res.writeHead(status, headers);
	res.end(JSON.stringify(body));
}

function getForwardedCookie(req: http.IncomingMessage) {
	return typeof req.headers.cookie === "string" ? req.headers.cookie : "";
}

function getBearerToken(req: http.IncomingMessage) {
	const authorization = req.headers.authorization;
	if (typeof authorization !== "string" || !authorization.startsWith("Bearer ")) {
		return "";
	}
	return authorization.slice("Bearer ".length).trim();
}

async function proxyBarbotJson(req: http.IncomingMessage, res: http.ServerResponse, path: string, init?: RequestInit) {
	try {
		const response = await fetch(`${BARBOT_BASE_URL}${path}`, {
			...init,
			headers: {
				Cookie: getForwardedCookie(req),
				...(init?.headers || {}),
			},
		});
		const text = await response.text();
		res.writeHead(response.status, {
			"Content-Type": response.headers.get("content-type") || "application/json; charset=utf-8",
			...corsHeaders(req),
		});
		res.end(text);
	} catch (error) {
		sendJson(req, res, 502, {
			error: error instanceof Error ? error.message : "Barbot request failed",
		});
	}
}

function redirectToBarbotAuthorize(req: http.IncomingMessage, res: http.ServerResponse, url: URL) {
	const redirectUri = url.searchParams.get("redirectUri") || "http://localhost:5173/auth/callback";
	const state = url.searchParams.get("state") || "/";
	const audience = url.searchParams.get("audience") || BARBOT_AUDIENCE;
	const authorizeUrl = new URL("/zh/authorize-extension", BARBOT_BASE_URL);
	authorizeUrl.searchParams.set("audience", audience);
	authorizeUrl.searchParams.set("redirectUri", redirectUri);
	authorizeUrl.searchParams.set("state", state);
	res.writeHead(302, {
		Location: authorizeUrl.toString(),
		...corsHeaders(req),
	});
	res.end();
}

/** Strip fully buffered `<think>...</think>` blocks (Dify / Claude-style). */
function stripThinkingComplete(text: string): string {
	return text.replace(/<think\b[\s\S]*?<\/think>/gi, "");
}

type DifyEventPayload = {
	event?: string;
	answer?: string;
	message?: string;
	code?: string;
	status?: number;
	id?: string;
	message_id?: string;
	conversation_id?: string;
	task_id?: string;
	metadata?: unknown;
	usage?: unknown;
	[key: string]: unknown;
};

type DifyUsage = {
	prompt_tokens?: number;
	completion_tokens?: number;
	total_tokens?: number;
};

type OpenAICompatUsage = {
	input_tokens?: number;
	output_tokens?: number;
	total_tokens?: number;
};

function parseSseChunks(buffer: string) {
	const parts = buffer.split("\n\n");
	return {
		events: parts.slice(0, -1),
		remainder: parts[parts.length - 1] || "",
	};
}

function parseSseEvent(rawEvent: string): DifyEventPayload | null {
	const data = rawEvent
		.split("\n")
		.filter((line) => line.startsWith("data:"))
		.map((line) => line.slice(5).trim())
		.join("\n");

	if (!data) return null;

	try {
		return JSON.parse(data) as DifyEventPayload;
	} catch {
		return null;
	}
}

function extractAgentThoughtText(payload: DifyEventPayload): string {
	const data = payload.data as Record<string, unknown> | undefined;
	const thoughtTop = payload.thought;
	const candidates: unknown[] = [
		typeof thoughtTop === "string" ? thoughtTop : undefined,
		payload.answer,
		payload.message,
		data?.thought,
		data?.message,
		data?.tool_input,
		data?.observation,
	];
	for (const candidate of candidates) {
		if (typeof candidate === "string" && candidate.trim()) {
			return candidate.trim();
		}
	}
	return "";
}

function sanitizeThoughtSnippet(text: string): string {
	return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim();
}

function extractDifyUsage(payload: DifyEventPayload): DifyUsage | undefined {
	const metadata = payload.metadata as Record<string, unknown> | undefined;
	const candidates = [metadata?.usage, payload.usage];
	for (const candidate of candidates) {
		if (!candidate || typeof candidate !== "object") continue;
		const usage = candidate as Record<string, unknown>;
		const promptTokens = Number(usage.prompt_tokens ?? 0);
		const completionTokens = Number(usage.completion_tokens ?? 0);
		const totalTokens = Number(usage.total_tokens ?? promptTokens + completionTokens);
		if (promptTokens > 0 || completionTokens > 0 || totalTokens > 0) {
			return {
				prompt_tokens: Number.isFinite(promptTokens) ? promptTokens : 0,
				completion_tokens: Number.isFinite(completionTokens) ? completionTokens : 0,
				total_tokens: Number.isFinite(totalTokens) ? totalTokens : 0,
			};
		}
	}
	return undefined;
}

async function reportUsageToBarbot(args: {
	authToken: string;
	requestId: string;
	usage?: DifyUsage | OpenAICompatUsage;
	conversationId?: string;
	taskId?: string;
	provider?: string;
	model?: string;
}) {
	const token = args.authToken || BARBOT_USAGE_TOKEN;
	if (!token || !args.requestId) return;

	const usage = args.usage as (DifyUsage & OpenAICompatUsage) | undefined;
	const inputTokens = Math.max(0, Math.floor(usage?.prompt_tokens ?? usage?.input_tokens ?? 0));
	const outputTokens = Math.max(0, Math.floor(usage?.completion_tokens ?? usage?.output_tokens ?? 0));
	const totalTokens = Math.max(0, Math.floor(usage?.total_tokens ?? inputTokens + outputTokens));

	try {
		const response = await fetch(`${BARBOT_BASE_URL}/api/v1/usage/report`, {
			method: "POST",
			headers: {
				Authorization: `Bearer ${token}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				app_id: BARBOT_USAGE_APP_ID,
				product: BARBOT_USAGE_PRODUCT,
				type: "chat",
				provider: args.provider || BARBOT_USAGE_PROVIDER,
				model: args.model || BARBOT_USAGE_MODEL,
				tokens: totalTokens,
				input_tokens: inputTokens,
				output_tokens: outputTokens,
				request_id: args.requestId,
				metadata: {
					conversation_id: args.conversationId,
					task_id: args.taskId,
					source:
						args.provider === OPENAI_COMPAT_PROVIDER ? "pi-agent-openai-compatible-bff" : "pi-agent-dify-bff",
				},
			}),
		});
		if (!response.ok) {
			const text = await response.text();
			console.warn(`Barbot usage report failed (${response.status}): ${text.slice(0, 240)}`);
		}
	} catch (error) {
		console.warn("Barbot usage report failed:", error);
	}
}

function responsesEndpoint() {
	if (OPENAI_COMPAT_BASE_URL.endsWith("/v1")) {
		return `${OPENAI_COMPAT_BASE_URL}/responses`;
	}
	return `${OPENAI_COMPAT_BASE_URL}/v1/responses`;
}

function normalizeOpenAIMessage(message: unknown) {
	const item = message as Record<string, unknown>;
	const role = item.role === "assistant" || item.role === "system" ? item.role : "user";
	const rawContent = item.content;
	let content = "";
	if (typeof rawContent === "string") {
		content = rawContent;
	} else if (Array.isArray(rawContent)) {
		content = rawContent
			.map((part) => {
				if (!part || typeof part !== "object") return "";
				const value = part as Record<string, unknown>;
				return typeof value.text === "string" ? value.text : "";
			})
			.filter(Boolean)
			.join("\n");
	}
	return { role, content };
}

function parseOpenAICompatUsage(value: unknown): OpenAICompatUsage | undefined {
	if (!value || typeof value !== "object") return undefined;
	const usage = value as Record<string, unknown>;
	const inputTokens = Number(usage.input_tokens ?? usage.prompt_tokens ?? 0);
	const outputTokens = Number(usage.output_tokens ?? usage.completion_tokens ?? 0);
	const totalTokens = Number(usage.total_tokens ?? inputTokens + outputTokens);
	if (inputTokens > 0 || outputTokens > 0 || totalTokens > 0) {
		return {
			input_tokens: Number.isFinite(inputTokens) ? inputTokens : 0,
			output_tokens: Number.isFinite(outputTokens) ? outputTokens : 0,
			total_tokens: Number.isFinite(totalTokens) ? totalTokens : 0,
		};
	}
	return undefined;
}

function extractOpenAICompatDelta(payload: Record<string, unknown>) {
	const type = payload.type;
	if (type === "response.output_text.delta" && typeof payload.delta === "string") {
		return payload.delta;
	}
	if (type === "response.text.delta" && typeof payload.delta === "string") {
		return payload.delta;
	}
	if (typeof payload.delta === "string") {
		return payload.delta;
	}
	return "";
}

async function proxyOpenAICompatChat(req: http.IncomingMessage, res: http.ServerResponse) {
	if (!OPENAI_COMPAT_API_KEY) {
		sendJson(req, res, 500, { error: "OPENAI_API_KEY is not set" });
		return;
	}

	const body = (await readJsonBody(req)) as Record<string, unknown>;
	const model = typeof body.model === "string" && body.model.trim() ? body.model.trim() : OPENAI_COMPAT_MODELS[0];
	if (!OPENAI_COMPAT_MODELS.includes(model)) {
		sendJson(req, res, 400, { error: `model is not available: ${model}` });
		return;
	}

	const messages = Array.isArray(body.messages)
		? body.messages.map(normalizeOpenAIMessage).filter((m) => m.content)
		: [];
	if (messages.length === 0) {
		sendJson(req, res, 400, { error: "messages are required" });
		return;
	}

	const controller = new AbortController();
	req.on("close", () => controller.abort());

	let upstream: Response;
	try {
		upstream = await fetch(responsesEndpoint(), {
			method: "POST",
			headers: {
				Authorization: `Bearer ${OPENAI_COMPAT_API_KEY}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				model,
				input: messages,
				stream: true,
				store: false,
				reasoning: { effort: "xhigh" },
			}),
			signal: controller.signal,
		});
	} catch (error) {
		sendJson(req, res, 502, { error: error instanceof Error ? error.message : "OpenAI-compatible request failed" });
		return;
	}

	if (!upstream.ok || !upstream.body) {
		const text = await upstream.text();
		sendJson(req, res, upstream.status, { error: text || upstream.statusText });
		return;
	}

	res.writeHead(200, {
		"Content-Type": "text/event-stream; charset=utf-8",
		"Cache-Control": "no-cache, no-transform",
		Connection: "keep-alive",
		...corsHeaders(req),
	});

	const reader = upstream.body.getReader();
	const decoder = new TextDecoder();
	let buffer = "";
	let responseId = "";
	let latestUsage: OpenAICompatUsage | undefined;
	let sawText = false;
	const barbotAuthToken = getBearerToken(req);

	const writePayload = (payload: unknown) => {
		res.write(`data: ${JSON.stringify(payload)}\n\n`);
	};

	try {
		while (true) {
			const { value, done } = await reader.read();
			if (done) break;
			buffer += decoder.decode(value, { stream: true });
			const { events, remainder } = parseSseChunks(buffer);
			buffer = remainder;
			for (const rawEvent of events) {
				const payload = parseSseEvent(rawEvent) as Record<string, unknown> | null;
				if (!payload) continue;
				if (typeof payload.response === "object" && payload.response) {
					const response = payload.response as Record<string, unknown>;
					responseId = (typeof response.id === "string" && response.id) || responseId;
					latestUsage = parseOpenAICompatUsage(response.usage) || latestUsage;
				}
				responseId = (typeof payload.response_id === "string" && payload.response_id) || responseId;
				latestUsage = parseOpenAICompatUsage(payload.usage) || latestUsage;
				const delta = extractOpenAICompatDelta(payload);
				if (delta) {
					sawText = true;
					writePayload({ event: "message", answer: delta });
				}
				if (payload.type === "response.failed" || payload.type === "error") {
					writePayload({
						event: "error",
						message:
							typeof payload.message === "string"
								? payload.message
								: "OpenAI-compatible stream returned an error.",
						code: "openai_compat_stream_error",
						status: 502,
					});
				}
			}
		}
		if (buffer.trim()) {
			const { events } = parseSseChunks(`${buffer}\n\n`);
			for (const rawEvent of events) {
				const payload = parseSseEvent(rawEvent) as Record<string, unknown> | null;
				if (!payload) continue;
				const delta = extractOpenAICompatDelta(payload);
				if (delta) {
					sawText = true;
					writePayload({ event: "message", answer: delta });
				}
			}
		}
		await reportUsageToBarbot({
			authToken: barbotAuthToken,
			requestId: responseId || `${model}:${Date.now()}`,
			usage: latestUsage,
			provider: OPENAI_COMPAT_PROVIDER,
			model,
		});
		writePayload({
			event: "message_end",
			message_id: responseId,
			metadata: {
				usage: latestUsage
					? {
							prompt_tokens: latestUsage.input_tokens,
							completion_tokens: latestUsage.output_tokens,
							total_tokens: latestUsage.total_tokens,
						}
					: undefined,
			},
		});
		if (!sawText) {
			writePayload({ event: "error", message: "Model returned an empty response.", code: "empty_response" });
		}
	} catch (error) {
		if (!controller.signal.aborted) {
			writePayload({
				event: "error",
				message: error instanceof Error ? error.message : "OpenAI-compatible stream failed",
				status: 502,
				code: "openai_compat_bff_error",
			});
		}
	} finally {
		res.end();
	}
}

async function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
	const chunks: Buffer[] = [];
	for await (const chunk of req) {
		chunks.push(chunk as Buffer);
	}
	const raw = Buffer.concat(chunks).toString("utf8");
	if (!raw.trim()) return {};
	try {
		return JSON.parse(raw) as unknown;
	} catch {
		return {};
	}
}

async function fetchMessagesFallback(args: {
	conversationId: string;
	user: string;
	apiKey: string;
	responseId?: string;
}): Promise<string | undefined> {
	try {
		const url = new URL(`${DIFY_BASE_URL}/messages`);
		url.searchParams.set("conversation_id", args.conversationId);
		url.searchParams.set("user", args.user);
		url.searchParams.set("limit", "20");

		const response = await fetch(url.toString(), {
			headers: {
				Authorization: `Bearer ${args.apiKey}`,
			},
		});

		if (!response.ok) return undefined;

		const payload = (await response.json()) as {
			data?: Array<{ id?: string; message_id?: string; answer?: string }>;
		};
		const messages = payload.data || [];
		const matched = messages.find((m) => m.id === args.responseId || m.message_id === args.responseId) || messages[0];
		const answer = matched?.answer?.trim();
		return answer || undefined;
	} catch {
		return undefined;
	}
}

async function proxySseChat(req: http.IncomingMessage, res: http.ServerResponse) {
	const bodyUnknown = await readJsonBody(req);
	const body = bodyUnknown as Record<string, unknown>;
	const modelId = resolveDifyModelId(body.model);
	const difyApiKey = resolveDifyApiKey(modelId);
	const difyApiMode = resolveDifyApiMode(modelId);
	if (!difyApiKey) {
		sendJson(req, res, 500, {
			error: `Dify API key is not set for model: ${modelId}`,
		});
		return;
	}

	const query = typeof body.query === "string" ? body.query : "";
	const user = typeof body.user === "string" ? body.user : "";
	const inputSource = body.inputs && typeof body.inputs === "object" ? (body.inputs as Record<string, unknown>) : {};
	const rawPartNumber = inputSource.part_number ?? body.part_number;
	const partNumber =
		typeof rawPartNumber === "string" && rawPartNumber.trim()
			? rawPartNumber.trim()
			: extractPartNumberFromQuery(query);
	const upstreamBody =
		difyApiMode === "workflow"
			? {
					inputs: {
						...inputSource,
						query,
						part_number: partNumber,
					},
					response_mode: "streaming",
					user,
					files: body.files,
				}
			: {
					inputs: inputSource,
					query,
					response_mode: "streaming",
					conversation_id: body.conversation_id ?? "",
					user,
					files: body.files,
					auto_generate_name: body.auto_generate_name ?? true,
					workflow_id: body.workflow_id,
					trace_id: body.trace_id,
				};

	if (!query.trim()) {
		sendJson(req, res, 400, { error: "query is required" });
		return;
	}
	if (!user.trim()) {
		sendJson(req, res, 400, { error: "user is required" });
		return;
	}

	const controller = new AbortController();
	req.on("close", () => controller.abort());

	let upstream: Response;
	try {
		const endpoint = difyApiMode === "workflow" ? `${DIFY_BASE_URL}/workflows/run` : `${DIFY_BASE_URL}/chat-messages`;
		upstream = await fetch(endpoint, {
			method: "POST",
			headers: {
				Authorization: `Bearer ${difyApiKey}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify(upstreamBody),
			signal: controller.signal,
		});
	} catch (error) {
		const message = error instanceof Error ? error.message : "Upstream request failed";
		sendJson(req, res, 502, { error: message });
		return;
	}

	if (!upstream.ok || !upstream.body) {
		const text = await upstream.text();
		sendJson(req, res, upstream.status, { error: text || upstream.statusText });
		return;
	}

	res.writeHead(200, {
		"Content-Type": "text/event-stream; charset=utf-8",
		"Cache-Control": "no-cache, no-transform",
		Connection: "keep-alive",
		...corsHeaders(req),
	});

	const streamStart = Date.now();
	let sawForwardedMessage = false;
	let sawMessageEnd = false;
	let sawStreamError = false;
	let syntheticSent = false;
	let conversationId: string | undefined;
	let responseId: string | undefined;
	let taskId: string | undefined;
	let latestUsage: DifyUsage | undefined;
	let usageReported = false;
	let agentThoughtForwarded = 0;
	const barbotAuthToken = getBearerToken(req);

	const reportUsageOnce = async (payload?: DifyEventPayload) => {
		if (usageReported) return;
		if (payload) {
			latestUsage = extractDifyUsage(payload) || latestUsage;
		}
		const requestId = responseId || taskId || conversationId;
		if (!requestId) return;
		usageReported = true;
		await reportUsageToBarbot({
			authToken: barbotAuthToken,
			requestId,
			usage: latestUsage,
			conversationId,
			taskId,
		});
	};

	const hintInterval = setInterval(() => {
		if (sawForwardedMessage || syntheticSent) return;
		if (Date.now() - streamStart < FIRST_MESSAGE_HINT_MS) return;
		syntheticSent = true;
		clearInterval(hintInterval);
		const hint: DifyEventPayload = {
			event: "message",
			answer:
				"Still processing. Large workflows or tool runs can take a while; final answer will appear when ready.",
			created_at: Math.floor(Date.now() / 1000),
		};
		res.write(`data: ${JSON.stringify(hint)}\n\n`);
	}, 1000);

	const hardStop = setTimeout(() => {
		controller.abort();
	}, STREAM_HARD_LIMIT_MS);

	const reader = upstream.body.getReader();
	const decoder = new TextDecoder();
	let buffer = "";

	let thinkScratch = "";
	function scrubThinkingChunk(delta: string): string {
		thinkScratch += delta;
		thinkScratch = thinkScratch.replace(/<think\b[\s\S]*?<\/think>/gi, "");
		const open = thinkScratch.lastIndexOf("<think");
		if (open === -1) {
			const out = thinkScratch;
			thinkScratch = "";
			return out;
		}
		const out = thinkScratch.slice(0, open);
		thinkScratch = thinkScratch.slice(open);
		return out;
	}

	const handlePayload = async (payload: DifyEventPayload) => {
		const ev = payload.event;
		if (!ev || ev === "ping" || DROP_EVENTS.has(ev)) return;

		if (payload.conversation_id && typeof payload.conversation_id === "string") {
			conversationId = payload.conversation_id;
		}
		taskId = (typeof payload.task_id === "string" && payload.task_id) || taskId;
		responseId =
			(typeof payload.message_id === "string" && payload.message_id) ||
			(typeof payload.id === "string" && payload.id) ||
			responseId;
		latestUsage = extractDifyUsage(payload) || latestUsage;

		if (ev === "agent_thought") {
			if (!FORWARD_AGENT_THOUGHT || agentThoughtForwarded >= MAX_AGENT_THOUGHT_EVENTS_PER_STREAM) {
				return;
			}
			const raw = extractAgentThoughtText(payload);
			const sanitized = sanitizeThoughtSnippet(raw);
			if (!sanitized) return;
			const clipped =
				sanitized.length > MAX_AGENT_THOUGHT_CHARS
					? `${sanitized.slice(0, MAX_AGENT_THOUGHT_CHARS - 1)}…`
					: sanitized;
			agentThoughtForwarded += 1;
			res.write(`data: ${JSON.stringify({ event: "thought_delta", text: clipped })}\n\n`);
			return;
		}

		if (ev === "workflow_started") {
			res.write(
				`data: ${JSON.stringify({
					event: "node_progress",
					title: "Workflow",
					status: "started",
				})}\n\n`,
			);
			return;
		}

		if (ev === "node_started") {
			const data = payload.data as Record<string, unknown> | undefined;
			const title = typeof data?.title === "string" ? data.title : "Node";
			const nodeId = typeof data?.node_id === "string" ? data.node_id : undefined;
			const nodeType = typeof data?.node_type === "string" ? data.node_type : undefined;
			const index = typeof data?.index === "number" ? data.index : undefined;
			res.write(
				`data: ${JSON.stringify({
					event: "node_progress",
					title,
					node_id: nodeId,
					node_type: nodeType,
					status: "running",
					index,
				})}\n\n`,
			);
			return;
		}

		if (ev === "node_finished") {
			const data = payload.data as Record<string, unknown> | undefined;
			const title = typeof data?.title === "string" ? data.title : "Node";
			const nodeId = typeof data?.node_id === "string" ? data.node_id : undefined;
			const nodeType = typeof data?.node_type === "string" ? data.node_type : undefined;
			const index = typeof data?.index === "number" ? data.index : undefined;
			const rawStatus = typeof data?.status === "string" ? data.status : "succeeded";
			const status =
				rawStatus === "failed"
					? "failed"
					: rawStatus === "succeeded"
						? "succeeded"
						: rawStatus === "stopped"
							? "failed"
							: rawStatus;
			const elapsedRaw = data?.elapsed_time;
			const elapsed =
				typeof elapsedRaw === "number"
					? elapsedRaw
					: typeof elapsedRaw === "string"
						? Number(elapsedRaw)
						: undefined;
			res.write(
				`data: ${JSON.stringify({
					event: "node_progress",
					title,
					node_id: nodeId,
					node_type: nodeType,
					index,
					status,
					elapsed: typeof elapsed === "number" && Number.isFinite(elapsed) ? elapsed : undefined,
				})}\n\n`,
			);
			return;
		}

		if (ev === "workflow_finished") {
			const data = payload.data as Record<string, unknown> | undefined;
			const rawStatus = typeof data?.status === "string" ? data.status : "succeeded";
			const status =
				rawStatus === "failed"
					? "failed"
					: rawStatus === "stopped"
						? "failed"
						: rawStatus === "succeeded"
							? "succeeded"
							: rawStatus;
			const elapsedRaw = data?.elapsed_time;
			const elapsed =
				typeof elapsedRaw === "number"
					? elapsedRaw
					: typeof elapsedRaw === "string"
						? Number(elapsedRaw)
						: undefined;
			res.write(
				`data: ${JSON.stringify({
					event: "node_progress",
					title: "Workflow",
					status,
					elapsed: typeof elapsed === "number" && Number.isFinite(elapsed) ? elapsed : undefined,
				})}\n\n`,
			);
			if (difyApiMode === "workflow") {
				const answer = extractWorkflowOutputText(payload);
				if (answer) {
					sawForwardedMessage = true;
					res.write(
						`data: ${JSON.stringify({
							event: "message",
							answer,
							message_id: responseId,
							task_id: taskId,
						})}\n\n`,
					);
				}
				const endPayload: DifyEventPayload = {
					event: "message_end",
					message_id: responseId,
					id: responseId,
					task_id: taskId,
					metadata: payload.metadata,
					usage: payload.usage,
				};
				await reportUsageOnce(endPayload);
				sawMessageEnd = true;
				res.write(`data: ${JSON.stringify(endPayload)}\n\n`);
			}
			return;
		}

		if (ev === "message_replace") {
			thinkScratch = "";
			const answer = stripThinkingComplete(typeof payload.answer === "string" ? payload.answer : "");
			if (!answer) return;

			sawForwardedMessage = true;
			clearInterval(hintInterval);
			res.write(`data: ${JSON.stringify({ ...payload, event: "message_replace", answer })}\n\n`);
			return;
		}

		if (ev === "message_file") {
			sawForwardedMessage = true;
			clearInterval(hintInterval);
			res.write(`data: ${JSON.stringify(payload)}\n\n`);
			return;
		}

		if (ev === "message_end") {
			clearInterval(hintInterval);
			await reportUsageOnce(payload);
			if (!sawForwardedMessage && conversationId) {
				const fallback = await fetchMessagesFallback({
					conversationId,
					user,
					apiKey: difyApiKey,
					responseId,
				});
				if (fallback) {
					const cleaned = stripThinkingComplete(fallback);
					const msg: DifyEventPayload = {
						event: "message",
						message_id: responseId,
						conversation_id: conversationId,
						answer: cleaned,
						created_at: Math.floor(Date.now() / 1000),
					};
					res.write(`data: ${JSON.stringify(msg)}\n\n`);
					sawForwardedMessage = true;
				}
			}
			sawMessageEnd = true;
			res.write(`data: ${JSON.stringify(payload)}\n\n`);
			return;
		}

		if (ev === "error") {
			clearInterval(hintInterval);
			sawStreamError = true;
			res.write(`data: ${JSON.stringify(payload)}\n\n`);
			return;
		}

		// Agent / advanced chatflows may emit `agent_message` or other events that carry `answer`
		// instead of `message`. Normalize to `message` for the browser adapter.
		if (typeof payload.answer === "string") {
			const answer = scrubThinkingChunk(payload.answer);
			if (!answer) return;

			sawForwardedMessage = true;
			clearInterval(hintInterval);
			res.write(
				`data: ${JSON.stringify({
					...payload,
					event: "message",
					answer,
				})}\n\n`,
			);
		}
	};

	try {
		while (true) {
			const { value, done } = await reader.read();
			if (done) break;

			buffer += decoder.decode(value, { stream: true });
			const { events, remainder } = parseSseChunks(buffer);
			buffer = remainder;

			for (const rawEvent of events) {
				const payload = parseSseEvent(rawEvent);
				if (!payload?.event) continue;
				await handlePayload(payload);
			}
		}

		if (buffer.trim()) {
			const { events } = parseSseChunks(`${buffer}\n\n`);
			for (const rawEvent of events) {
				const payload = parseSseEvent(rawEvent);
				if (!payload?.event) continue;
				await handlePayload(payload);
			}
			buffer = "";
		}

		if (!sawMessageEnd && conversationId && !sawStreamError) {
			if (!sawForwardedMessage) {
				const fallback = await fetchMessagesFallback({
					conversationId,
					user,
					apiKey: difyApiKey,
					responseId,
				});
				if (fallback) {
					const cleaned = stripThinkingComplete(fallback);
					const msg: DifyEventPayload = {
						event: "message",
						message_id: responseId,
						conversation_id: conversationId,
						answer: cleaned,
						created_at: Math.floor(Date.now() / 1000),
					};
					res.write(`data: ${JSON.stringify(msg)}\n\n`);
					sawForwardedMessage = true;
				}
			}
			const endPayload: DifyEventPayload = {
				event: "message_end",
				conversation_id: conversationId,
				message_id: responseId,
				id: responseId,
				metadata: {},
			};
			await reportUsageOnce(endPayload);
			res.write(`data: ${JSON.stringify(endPayload)}\n\n`);
			sawMessageEnd = true;
		}
	} catch (error) {
		if (!controller.signal.aborted) {
			const message = error instanceof Error ? error.message : "Stream error";
			const errPayload: DifyEventPayload = {
				event: "error",
				message,
				status: 502,
				code: "bff_stream_error",
			};
			res.write(`data: ${JSON.stringify(errPayload)}\n\n`);
		}
	} finally {
		thinkScratch = "";
		clearInterval(hintInterval);
		clearTimeout(hardStop);
		res.end();
	}
}

async function proxyStop(req: http.IncomingMessage, res: http.ServerResponse) {
	const body = (await readJsonBody(req)) as { task_id?: string; user?: string; model?: string };
	const modelId = resolveDifyModelId(body.model);
	const difyApiKey = resolveDifyApiKey(modelId);
	const difyApiMode = resolveDifyApiMode(modelId);
	if (!difyApiKey) {
		sendJson(req, res, 500, { error: `Dify API key is not set for model: ${modelId}` });
		return;
	}

	const taskId = body.task_id;
	const user = body.user;
	if (!taskId || !user) {
		sendJson(req, res, 400, { error: "task_id and user are required" });
		return;
	}

	try {
		const endpoint =
			difyApiMode === "workflow"
				? `${DIFY_BASE_URL}/workflows/tasks/${encodeURIComponent(taskId)}/stop`
				: `${DIFY_BASE_URL}/chat-messages/${encodeURIComponent(taskId)}/stop`;
		const upstream = await fetch(endpoint, {
			method: "POST",
			headers: {
				Authorization: `Bearer ${difyApiKey}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ user }),
		});
		const text = await upstream.text();
		res.writeHead(upstream.status, {
			"Content-Type": upstream.headers.get("content-type") || "application/json",
			...corsHeaders(req),
		});
		res.end(text);
	} catch (error) {
		const message = error instanceof Error ? error.message : "Stop request failed";
		sendJson(req, res, 502, { error: message });
	}
}

async function proxyGet(req: http.IncomingMessage, res: http.ServerResponse, difyPath: string) {
	const hostUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
	const modelId = resolveDifyModelId(hostUrl.searchParams.get("model"));
	const difyApiKey = resolveDifyApiKey(modelId);
	if (!difyApiKey) {
		sendJson(req, res, 500, { error: `Dify API key is not set for model: ${modelId}` });
		return;
	}

	const target = new URL(`${DIFY_BASE_URL}${difyPath}`);
	hostUrl.searchParams.forEach((value, key) => {
		target.searchParams.set(key, value);
	});

	try {
		const upstream = await fetch(target.toString(), {
			headers: {
				Authorization: `Bearer ${difyApiKey}`,
			},
		});
		const text = await upstream.text();
		res.writeHead(upstream.status, {
			"Content-Type": upstream.headers.get("content-type") || "application/json",
			...corsHeaders(req),
		});
		res.end(text);
	} catch (error) {
		const message = error instanceof Error ? error.message : "Proxy request failed";
		sendJson(req, res, 502, { error: message });
	}
}

const server = http.createServer((req, res) => {
	if (!req.url) {
		res.writeHead(400).end();
		return;
	}

	const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);

	if (req.method === "OPTIONS") {
		res.writeHead(204, corsHeaders(req)).end();
		return;
	}

	if (req.method === "POST" && url.pathname === "/api/chat") {
		void proxySseChat(req, res);
		return;
	}

	if (req.method === "POST" && url.pathname === "/api/llm/chat") {
		void proxyOpenAICompatChat(req, res);
		return;
	}

	if (req.method === "GET" && url.pathname === "/api/barbot/session") {
		void proxyBarbotJson(req, res, "/api/auth/session", { cache: "no-store" });
		return;
	}

	if (req.method === "GET" && url.pathname === "/api/barbot/token") {
		void proxyBarbotJson(req, res, `/api/extension/token?aud=${encodeURIComponent(BARBOT_AUDIENCE)}`, {
			cache: "no-store",
		});
		return;
	}

	if (req.method === "GET" && url.pathname === "/api/barbot/user-info") {
		const authorization = req.headers.authorization;
		void proxyBarbotJson(req, res, "/api/extension/user-info", {
			cache: "no-store",
			headers: authorization ? { Authorization: authorization } : {},
		});
		return;
	}

	if (req.method === "GET" && url.pathname === "/api/barbot/entitlement") {
		const authorization = req.headers.authorization;
		void proxyBarbotJson(req, res, "/api/extension/entitlement?product=pi-web-ui", {
			cache: "no-store",
			headers: authorization ? { Authorization: authorization } : {},
		});
		return;
	}

	if (req.method === "GET" && url.pathname === "/api/barbot/login") {
		redirectToBarbotAuthorize(req, res, url);
		return;
	}

	if (req.method === "GET" && url.pathname === "/api/barbot/dashboard") {
		res.writeHead(302, {
			Location: `${BARBOT_BASE_URL}/zh/settings/billing`,
			...corsHeaders(req),
		});
		res.end();
		return;
	}

	if (req.method === "POST" && url.pathname === "/api/stop") {
		void proxyStop(req, res);
		return;
	}

	if (req.method === "GET" && url.pathname === "/api/messages") {
		void proxyGet(req, res, "/messages");
		return;
	}

	if (req.method === "GET" && url.pathname === "/api/conversations") {
		void proxyGet(req, res, "/conversations");
		return;
	}

	sendJson(req, res, 404, { error: "Not found" });
});

server.listen(PORT, () => {
	console.log(`Dify BFF listening on http://localhost:${PORT}`);
	if (!resolveDifyApiKey(DIFY_DEFAULT_MODEL)) {
		console.warn("Warning: default Dify API key is empty; set DIFY_API_KEY or a model-specific key.");
	}
});
