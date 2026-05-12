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

const DROP_EVENTS = new Set(["ping", "agent_log", "tts_message", "tts_message_end"]);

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
	[key: string]: unknown;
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
	responseId?: string;
}): Promise<string | undefined> {
	try {
		const url = new URL(`${DIFY_BASE_URL}/messages`);
		url.searchParams.set("conversation_id", args.conversationId);
		url.searchParams.set("user", args.user);
		url.searchParams.set("limit", "20");

		const response = await fetch(url.toString(), {
			headers: {
				Authorization: `Bearer ${DIFY_API_KEY}`,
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
	if (!DIFY_API_KEY) {
		sendJson(req, res, 500, {
			error: "DIFY_API_KEY is not set",
		});
		return;
	}

	const bodyUnknown = await readJsonBody(req);
	const body = bodyUnknown as Record<string, unknown>;
	const upstreamBody = {
		inputs: body.inputs ?? {},
		query: body.query,
		response_mode: "streaming",
		conversation_id: body.conversation_id ?? "",
		user: body.user,
		files: body.files,
		auto_generate_name: body.auto_generate_name ?? true,
		workflow_id: body.workflow_id,
		trace_id: body.trace_id,
	};

	if (typeof upstreamBody.query !== "string" || !upstreamBody.query.trim()) {
		sendJson(req, res, 400, { error: "query is required" });
		return;
	}
	if (typeof upstreamBody.user !== "string" || !upstreamBody.user.trim()) {
		sendJson(req, res, 400, { error: "user is required" });
		return;
	}

	const controller = new AbortController();
	req.on("close", () => controller.abort());

	let upstream: Response;
	try {
		upstream = await fetch(`${DIFY_BASE_URL}/chat-messages`, {
			method: "POST",
			headers: {
				Authorization: `Bearer ${DIFY_API_KEY}`,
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
	let agentThoughtForwarded = 0;
	const user = upstreamBody.user as string;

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
		responseId =
			(typeof payload.message_id === "string" && payload.message_id) ||
			(typeof payload.id === "string" && payload.id) ||
			responseId;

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
			if (!sawForwardedMessage && conversationId) {
				const fallback = await fetchMessagesFallback({
					conversationId,
					user,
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
	if (!DIFY_API_KEY) {
		sendJson(req, res, 500, { error: "DIFY_API_KEY is not set" });
		return;
	}

	const body = (await readJsonBody(req)) as { task_id?: string; user?: string };
	const taskId = body.task_id;
	const user = body.user;
	if (!taskId || !user) {
		sendJson(req, res, 400, { error: "task_id and user are required" });
		return;
	}

	try {
		const upstream = await fetch(`${DIFY_BASE_URL}/chat-messages/${encodeURIComponent(taskId)}/stop`, {
			method: "POST",
			headers: {
				Authorization: `Bearer ${DIFY_API_KEY}`,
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
	if (!DIFY_API_KEY) {
		sendJson(req, res, 500, { error: "DIFY_API_KEY is not set" });
		return;
	}

	const hostUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
	const target = new URL(`${DIFY_BASE_URL}${difyPath}`);
	hostUrl.searchParams.forEach((value, key) => {
		target.searchParams.set(key, value);
	});

	try {
		const upstream = await fetch(target.toString(), {
			headers: {
				Authorization: `Bearer ${DIFY_API_KEY}`,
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
	if (!DIFY_API_KEY) {
		console.warn("Warning: DIFY_API_KEY is empty; set it in the environment before chatting.");
	}
});
