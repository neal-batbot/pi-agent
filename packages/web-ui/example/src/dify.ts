/// <reference types="vite/client" />

import type { AssistantMessage, Context, Model, SimpleStreamOptions, Usage } from "../../../ai/dist/types.js";
import { createAssistantMessageEventStream } from "../../../ai/dist/utils/event-stream.js";
import { narrativeRunningLine } from "./dify-process-copy.js";

/** Upstream Dify app URL (metadata only; chat traffic goes through the local BFF). */
export const DIFY_BASE_URL = "http://156.224.28.114/v1";
export const DIFY_PROVIDER = "dify";
export const DIFY_API = "dify-chatflow";
export const DRAGONCODE_PROVIDER = "test_dragoncode";
export const DRAGONCODE_API = "openai-responses";
const DIFY_USER_STORAGE_KEY = "pi-web-ui-example:dify-user-id";
const DIFY_CONVERSATION_STORAGE_PREFIX = "pi-web-ui-example:dify-conversation:";

const EMPTY_USAGE: Usage = {
	input: 0,
	output: 0,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 0,
	cost: {
		input: 0,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0,
		total: 0,
	},
};

type DifyUsage = {
	prompt_tokens?: number;
	completion_tokens?: number;
	total_tokens?: number;
	prompt_price?: string | number;
	completion_price?: string | number;
	total_price?: string | number;
};

type DifyEventPayload = {
	event?: string;
	answer?: string;
	message?: string;
	code?: string;
	status?: number | string;
	title?: string;
	node_id?: string;
	node_type?: string;
	index?: number;
	elapsed?: number;
	id?: string;
	message_id?: string;
	conversation_id?: string;
	task_id?: string;
	metadata?: {
		usage?: DifyUsage;
	};
	usage?: DifyUsage;
	/** BFF forwards capped agent_thought snippets as `thought_delta`. */
	text?: string;
};

type DifyHistoryMessage = {
	id?: string;
	message_id?: string;
	answer?: string;
};

/** Local BFF prefix (Vite proxies `/api` to the Node server). Override with `VITE_BFF_URL`. */
export function getDifyBffBaseUrl(): string {
	const raw = import.meta.env.VITE_BFF_URL as string | undefined;
	const trimmed = (raw || "/api").trim().replace(/\/+$/, "");
	return trimmed.length > 0 ? trimmed : "/api";
}

export const DIFY_MODEL: Model<any> = {
	id: "mcuAgent_v2",
	name: "mcuAgent_v2",
	api: DIFY_API,
	provider: DIFY_PROVIDER,
	baseUrl: DIFY_BASE_URL,
	reasoning: false,
	input: ["text"],
	cost: {
		input: 0,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0,
	},
	contextWindow: 128000,
	maxTokens: 8192,
};

export const DIFY_MCU_AGENT_V3_MODEL: Model<any> = {
	...DIFY_MODEL,
	id: "mcuAgent_v3",
	name: "TI",
};

export const DIFY_MODELS: Model<any>[] = [DIFY_MODEL, DIFY_MCU_AGENT_V3_MODEL];

export const DRAGONCODE_GPT55_MODEL: Model<any> = {
	id: "gpt-5.5",
	name: "gpt-5.5",
	api: DRAGONCODE_API,
	provider: DRAGONCODE_PROVIDER,
	baseUrl: "https://dragoncode.codes",
	reasoning: true,
	thinkingLevelMap: { xhigh: "xhigh" },
	input: ["text"],
	cost: {
		input: 5,
		output: 30,
		cacheRead: 0.5,
		cacheWrite: 0,
	},
	contextWindow: 1000000,
	maxTokens: 128000,
	compat: {
		sendSessionIdHeader: true,
		supportsLongCacheRetention: true,
	},
};

export const BARBOT_HARVEY_MODELS: Model<any>[] = [
	{
		...DRAGONCODE_GPT55_MODEL,
		id: "gpt-5.3-codex",
		name: "gpt-5.3-codex",
		provider: "barbot-harvey",
		baseUrl: "https://harveycodeai.com/v1",
	},
	{
		...DRAGONCODE_GPT55_MODEL,
		id: "gpt-5.2",
		name: "gpt-5.2",
		provider: "barbot-harvey",
		baseUrl: "https://harveycodeai.com/v1",
	},
	{
		...DRAGONCODE_GPT55_MODEL,
		id: "gpt-5.4",
		name: "gpt-5.4",
		provider: "barbot-harvey",
		baseUrl: "https://harveycodeai.com/v1",
	},
];

export const AVAILABLE_MODELS: Model<any>[] = [DIFY_MODEL, DIFY_MCU_AGENT_V3_MODEL, ...BARBOT_HARVEY_MODELS];

export function getDifyUserId(): string {
	const existing = window.localStorage.getItem(DIFY_USER_STORAGE_KEY);
	if (existing) return existing;

	const userId = crypto.randomUUID();
	window.localStorage.setItem(DIFY_USER_STORAGE_KEY, userId);
	return userId;
}

export function getStoredDifyConversationId(sessionId?: string): string | undefined {
	if (!sessionId) return undefined;
	return window.localStorage.getItem(`${DIFY_CONVERSATION_STORAGE_PREFIX}${sessionId}`) || undefined;
}

export function setStoredDifyConversationId(sessionId: string, conversationId: string) {
	window.localStorage.setItem(`${DIFY_CONVERSATION_STORAGE_PREFIX}${sessionId}`, conversationId);
}

export function clearStoredDifyConversationId(sessionId?: string) {
	if (!sessionId) return;
	window.localStorage.removeItem(`${DIFY_CONVERSATION_STORAGE_PREFIX}${sessionId}`);
}

function extractLatestUserQuery(context: Context): string {
	for (let i = context.messages.length - 1; i >= 0; i--) {
		const message = context.messages[i];
		if (message.role !== "user") continue;

		if (typeof message.content === "string") {
			return message.content;
		}

		return message.content
			.filter((item) => item.type === "text")
			.map((item) => item.text)
			.join("\n")
			.trim();
	}

	return "";
}

function textFromMessageContent(message: Context["messages"][number]): string {
	if (typeof message.content === "string") {
		return message.content;
	}
	if (Array.isArray(message.content)) {
		return message.content
			.filter((item) => item.type === "text")
			.map((item) => item.text)
			.join("\n")
			.trim();
	}
	return "";
}

function toOpenAICompatMessages(context: Context) {
	const messages: Array<{ role: "system" | "user" | "assistant"; content: string }> = [];
	if (context.systemPrompt?.trim()) {
		messages.push({ role: "system", content: context.systemPrompt.trim() });
	}
	for (const message of context.messages) {
		if (message.role !== "user" && message.role !== "assistant") continue;
		const content = textFromMessageContent(message);
		if (!content) continue;
		messages.push({ role: message.role, content });
	}
	return messages;
}

function parseSsePayloads(buffer: string) {
	const parts = buffer.split("\n\n");
	const payloads = parts
		.slice(0, -1)
		.map((part) =>
			part
				.split("\n")
				.filter((line) => line.startsWith("data:"))
				.map((line) => line.slice(5).trim())
				.join("\n"),
		)
		.filter(Boolean)
		.map((data) => {
			try {
				return JSON.parse(data) as DifyEventPayload;
			} catch {
				return null;
			}
		})
		.filter((payload): payload is DifyEventPayload => Boolean(payload));
	return {
		payloads,
		remainder: parts[parts.length - 1] || "",
	};
}

function toNumber(value: string | number | undefined): number {
	if (typeof value === "number") return value;
	if (typeof value === "string") {
		const parsed = Number(value);
		return Number.isFinite(parsed) ? parsed : 0;
	}
	return 0;
}

function toUsage(usage?: DifyUsage): Usage {
	if (!usage) return { ...EMPTY_USAGE, cost: { ...EMPTY_USAGE.cost } };

	return {
		input: usage.prompt_tokens ?? 0,
		output: usage.completion_tokens ?? 0,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: usage.total_tokens ?? (usage.prompt_tokens ?? 0) + (usage.completion_tokens ?? 0),
		cost: {
			input: toNumber(usage.prompt_price),
			output: toNumber(usage.completion_price),
			cacheRead: 0,
			cacheWrite: 0,
			total: toNumber(usage.total_price),
		},
	};
}

function createPartialMessage(model: Model<any>): AssistantMessage {
	return {
		role: "assistant",
		content: [],
		api: model.api,
		provider: model.provider,
		model: model.id,
		usage: { ...EMPTY_USAGE, cost: { ...EMPTY_USAGE.cost } },
		stopReason: "stop",
		timestamp: Date.now(),
	};
}

/** Stable id for correlating node_started -> node_finished when `node_id` is missing. */
function stableNodeProgressKey(payload: DifyEventPayload): string {
	const id = typeof payload.node_id === "string" && payload.node_id.length > 0 ? payload.node_id : "";
	if (id) return id;
	const title = typeof payload.title === "string" ? payload.title : "node";
	const idx = typeof payload.index === "number" ? String(payload.index) : "na";
	return `${title}\0${idx}`;
}

function sanitizeInlineCodeSegment(value: string): string {
	return value.replace(/`/g, "'");
}

/** Compact narrative header (goal folded into collapsed Thinking chrome). */
function formatProgressSectionMarkdown(): string {
	return "## Progress\n\n";
}

function formatWorkflowCompletionFooter(payload: DifyEventPayload): string {
	const elapsed =
		typeof payload.elapsed === "number" && Number.isFinite(payload.elapsed) ? payload.elapsed : undefined;
	const ok = payload.status === "succeeded";
	const upstreamPart = elapsed !== undefined ? `（workflow ${elapsed.toFixed(2)}s）` : "";
	if (ok) {
		return `\n_检索与验证完成${upstreamPart}，以下是结论与依据_\n`;
	}
	return `\n_流程未完成${upstreamPart}，请查看下方说明或重试_\n`;
}

function formatImplicitStreamCompletionFooter(): string {
	return `\n_检索与验证完成，以下是结论与依据_\n`;
}

/** Wall-clock duration since first progress in this browser stream (not Dify server clock). */
function formatWallClockFooter(streamStartedAt: number): string {
	const ms = Date.now() - streamStartedAt;
	return `\n_Wall clock · ${formatDurationHuman(ms)}_\n`;
}

function formatDurationHuman(ms: number): string {
	const sec = Math.max(0, Math.floor(ms / 1000));
	const h = Math.floor(sec / 3600);
	const m = Math.floor((sec % 3600) / 60);
	const s = sec % 60;
	if (h > 0) return `${h}h ${m}m ${s}s`;
	if (m > 0) return `${m}m ${s}s`;
	return `${s}s`;
}

/**
 * One table row per completed node. Completion order is assumed to match pipeline order
 * (thinking_delta only appends).
 */
function formatFinishedNodeTableRow(ordinal: number, payload: DifyEventPayload, fallbackType?: string): string {
	const title = typeof payload.title === "string" ? payload.title : "Step";
	const safeTitle = title.replace(/\|/g, "\\|").replace(/\*/g, "\\*");
	const rawType =
		(typeof payload.node_type === "string" && payload.node_type) ||
		(fallbackType && fallbackType.length > 0 ? fallbackType : "node");
	const nodeType = sanitizeInlineCodeSegment(rawType).replace(/\|/g, "\\|");
	const elapsed =
		typeof payload.elapsed === "number" && Number.isFinite(payload.elapsed) ? payload.elapsed : undefined;
	const failed = payload.status === "failed";
	let timeCell: string;
	if (failed) {
		timeCell = elapsed !== undefined ? `failed (${elapsed.toFixed(2)}s)` : "failed";
	} else {
		timeCell = elapsed !== undefined ? `${elapsed.toFixed(2)}s` : "—";
	}
	timeCell = timeCell.replace(/\|/g, "\\|");
	return `| ${ordinal} | ${safeTitle} | ${nodeType} | ${timeCell} |\n`;
}

function formatThoughtBlockquote(text: string): string {
	const normalized = text.trim().replace(/\r\n/g, "\n");
	const lines = normalized.split("\n").map((line) => line.replace(/^>\s?/, ""));
	const quoted = lines.map((line) => `> ${line}`).join("\n");
	return `\n${quoted}\n\n`;
}

function createErrorMessage(model: Model<any>, message: string, reason: "error" | "aborted") {
	return {
		...createPartialMessage(model),
		stopReason: reason,
		errorMessage: message,
	};
}

async function stopDifyTask(baseUrl: string, taskId: string, user: string, modelId: string) {
	try {
		await fetch(`${baseUrl}/stop`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ task_id: taskId, user, model: modelId }),
		});
	} catch (error) {
		console.warn("Failed to stop Dify task:", error);
	}
}

async function fetchDifyMessageAnswer(
	baseUrl: string,
	conversationId: string,
	user: string,
	modelId: string,
	responseId?: string,
): Promise<string | undefined> {
	try {
		const url = new URL(`${baseUrl}/messages`, window.location.href);
		url.searchParams.set("conversation_id", conversationId);
		url.searchParams.set("user", user);
		url.searchParams.set("model", modelId);
		url.searchParams.set("limit", "20");

		const response = await fetch(url.toString());

		if (!response.ok) return undefined;

		const payload = (await response.json()) as { data?: DifyHistoryMessage[] };
		const messages = payload.data || [];
		const matchedMessage =
			messages.find((message) => message.id === responseId || message.message_id === responseId) || messages[0];
		const answer = matchedMessage?.answer?.trim();
		return answer || undefined;
	} catch {
		return undefined;
	}
}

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

export function createDifyStreamFn(config?: {
	baseUrl?: string;
	getConversationId?: () => string | undefined;
	setConversationId?: (conversationId: string) => void;
	getUserId?: () => string;
	getAuthToken?: () => string | undefined;
}) {
	const baseUrl = (config?.baseUrl ?? getDifyBffBaseUrl()).replace(/\/+$/, "");

	return (model: Model<any>, context: Context, options?: SimpleStreamOptions) => {
		const stream = createAssistantMessageEventStream();

		void (async () => {
			const partial = createPartialMessage(model);
			const query = extractLatestUserQuery(context);
			const user = config?.getUserId?.() || getDifyUserId();
			const conversationId = config?.getConversationId?.();
			let taskId: string | undefined;
			let responseId: string | undefined;
			let textStarted = false;
			let usage = { ...EMPTY_USAGE, cost: { ...EMPTY_USAGE.cost } };

			if (!query.trim()) {
				stream.push({
					type: "error",
					reason: "error",
					error: createErrorMessage(model, "No user query found to send to Dify.", "error"),
				});
				return;
			}

			const abortHandler = () => {
				if (taskId) {
					void stopDifyTask(baseUrl, taskId, user, model.id);
				}
			};

			options?.signal?.addEventListener("abort", abortHandler, { once: true });

			try {
				const authToken = config?.getAuthToken?.();
				const response = await fetch(`${baseUrl}/chat`, {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
					},
					body: JSON.stringify({
						model: model.id,
						inputs: {},
						query,
						conversation_id: conversationId || "",
						user,
						auto_generate_name: true,
					}),
					signal: options?.signal,
				});

				if (!response.ok || !response.body) {
					const errorText = await response.text();
					stream.push({
						type: "error",
						reason: "error",
						error: createErrorMessage(
							model,
							errorText || `Dify request failed with status ${response.status}.`,
							"error",
						),
					});
					return;
				}

				stream.push({ type: "start", partial });

				let thinkingOpen = false;
				let thinkingContentIndex = -1;
				let textContentIdx = -1;

				function ensureThinkingStarted() {
					if (thinkingOpen) return;
					thinkingContentIndex = partial.content.length;
					partial.content.push({ type: "thinking", thinking: "" });
					stream.push({ type: "thinking_start", contentIndex: thinkingContentIndex, partial });
					thinkingOpen = true;
				}

				function endThinkingIfOpen() {
					if (!thinkingOpen || thinkingContentIndex < 0) return;
					const block = partial.content[thinkingContentIndex];
					if (block?.type !== "thinking") return;
					stream.push({
						type: "thinking_end",
						contentIndex: thinkingContentIndex,
						content: block.thinking,
						partial,
					});
					thinkingOpen = false;
				}

				function ensureTextStarted() {
					if (textStarted) return;
					textContentIdx = partial.content.length;
					partial.content.push({ type: "text", text: "" });
					stream.push({ type: "text_start", contentIndex: textContentIdx, partial });
					textStarted = true;
				}

				const reader = response.body.getReader();
				const decoder = new TextDecoder();
				let buffer = "";
				let messageEnded = false;

				const runningNodes = new Map<string, { title: string; nodeType: string; index?: number }>();
				const finishedProgressKeys = new Set<string>();
				let progressSectionEmitted = false;
				const auditRows: string[] = [];
				let auditFlushed = false;
				let narrativeCompletionEmitted = false;
				let progressWallClockStart: number | undefined;
				let wallClockFooterEmitted = false;
				let completedStepOrdinal = 0;

				function ensureProgressSectionHeader() {
					if (progressSectionEmitted) return;
					progressSectionEmitted = true;
					appendThinkingMarkdown(formatProgressSectionMarkdown());
				}

				function flushAuditTable() {
					if (auditFlushed || auditRows.length === 0) return;
					auditFlushed = true;
					appendThinkingMarkdown(
						`\n\n| # | Step | Type | Time |\n| --- | --- | --- | --- |\n${auditRows.join("")}`,
					);
				}

				function appendThinkingMarkdown(delta: string) {
					if (progressWallClockStart === undefined) {
						progressWallClockStart = Date.now();
					}
					ensureThinkingStarted();
					const block = partial.content[thinkingContentIndex];
					if (block?.type === "thinking") {
						block.thinking += delta;
					}
					stream.push({
						type: "thinking_delta",
						contentIndex: thinkingContentIndex,
						delta,
						partial,
					});
				}

				function appendWallClockFooterOnce() {
					if (wallClockFooterEmitted || progressWallClockStart === undefined || !thinkingOpen) {
						return;
					}
					wallClockFooterEmitted = true;
					appendThinkingMarkdown(formatWallClockFooter(progressWallClockStart));
				}

				while (true) {
					const { value, done } = await reader.read();
					if (done) break;

					buffer += decoder.decode(value, { stream: true });
					const { events, remainder } = parseSseChunks(buffer);
					buffer = remainder;

					for (const rawEvent of events) {
						const payload = parseSseEvent(rawEvent);
						if (!payload?.event || payload.event === "ping") continue;

						if (payload.event === "message_file") {
							continue;
						}

						taskId = payload.task_id || taskId;
						responseId = payload.message_id || payload.id || responseId;

						if (payload.conversation_id) {
							config?.setConversationId?.(payload.conversation_id);
						}

						if (payload.event === "thought_delta") {
							const thoughtText = typeof payload.text === "string" ? payload.text : "";
							if (!thoughtText.trim()) {
								continue;
							}
							appendThinkingMarkdown(formatThoughtBlockquote(thoughtText));
							continue;
						}

						if (payload.event === "node_progress") {
							const title = typeof payload.title === "string" ? payload.title : "";

							if (title === "Workflow" && payload.status === "started") {
								ensureProgressSectionHeader();
								continue;
							}

							if (title === "Workflow" && (payload.status === "succeeded" || payload.status === "failed")) {
								const wfKey = "__workflow_finished__";
								if (!finishedProgressKeys.has(wfKey)) {
									finishedProgressKeys.add(wfKey);
									appendThinkingMarkdown(formatWorkflowCompletionFooter(payload));
									flushAuditTable();
									narrativeCompletionEmitted = true;
								}
								appendWallClockFooterOnce();
								endThinkingIfOpen();
								continue;
							}

							if (payload.status === "running") {
								const key = stableNodeProgressKey(payload);
								const stepTitle = typeof payload.title === "string" ? payload.title : "Step";
								const nt = typeof payload.node_type === "string" ? payload.node_type : "";
								runningNodes.set(key, {
									title: stepTitle,
									nodeType: nt,
									index: typeof payload.index === "number" ? payload.index : undefined,
								});
								ensureProgressSectionHeader();
								appendThinkingMarkdown(`- ${narrativeRunningLine(stepTitle, nt)}\n`);
								continue;
							}

							if (payload.status === "succeeded" || payload.status === "failed") {
								const key = stableNodeProgressKey(payload);
								const meta = runningNodes.get(key);
								runningNodes.delete(key);
								if (finishedProgressKeys.has(key)) {
									continue;
								}
								finishedProgressKeys.add(key);
								const merged: DifyEventPayload = {
									...payload,
									node_type: payload.node_type ?? meta?.nodeType,
								};
								completedStepOrdinal += 1;
								ensureProgressSectionHeader();
								auditRows.push(formatFinishedNodeTableRow(completedStepOrdinal, merged, meta?.nodeType));
								continue;
							}

							continue;
						}

						if (payload.event === "message" || payload.event === "message_replace") {
							const answer = payload.answer || "";
							ensureTextStarted();
							const textBlock = partial.content[textContentIdx];
							if (textBlock?.type !== "text") {
								continue;
							}

							if (payload.event === "message_replace") {
								textBlock.text = answer;
							} else {
								textBlock.text += answer;
							}

							stream.push({
								type: "text_delta",
								contentIndex: textContentIdx,
								delta: answer,
								partial,
							});
							continue;
						}

						if (payload.event === "message_end") {
							usage = toUsage(payload.metadata?.usage || payload.usage);
							if (!textStarted && payload.conversation_id) {
								const fallbackAnswer = await fetchDifyMessageAnswer(
									baseUrl,
									payload.conversation_id,
									user,
									model.id,
									responseId,
								);
								if (fallbackAnswer) {
									ensureTextStarted();
									const fallbackBlock = partial.content[textContentIdx];
									if (fallbackBlock?.type === "text") {
										fallbackBlock.text = fallbackAnswer;
									}
									stream.push({
										type: "text_delta",
										contentIndex: textContentIdx,
										delta: fallbackAnswer,
										partial,
									});
								}
							}
							if (!narrativeCompletionEmitted && (completedStepOrdinal > 0 || progressSectionEmitted)) {
								appendThinkingMarkdown(formatImplicitStreamCompletionFooter());
								flushAuditTable();
								narrativeCompletionEmitted = true;
							}
							appendWallClockFooterOnce();
							endThinkingIfOpen();
							messageEnded = true;
							break;
						}

						if (payload.event === "error") {
							stream.push({
								type: "error",
								reason: "error",
								error: createErrorMessage(
									model,
									typeof payload.message === "string"
										? payload.message
										: typeof payload.code === "string"
											? payload.code
											: "Dify stream returned an error.",
									"error",
								),
							});
							return;
						}
					}

					if (messageEnded) {
						await reader.cancel();
						break;
					}
				}

				if (!narrativeCompletionEmitted && (completedStepOrdinal > 0 || progressSectionEmitted)) {
					appendThinkingMarkdown(formatImplicitStreamCompletionFooter());
					flushAuditTable();
					narrativeCompletionEmitted = true;
				}
				appendWallClockFooterOnce();
				endThinkingIfOpen();

				if (textStarted && textContentIdx >= 0) {
					const textBlock = partial.content[textContentIdx];
					stream.push({
						type: "text_end",
						contentIndex: textContentIdx,
						content: textBlock?.type === "text" ? textBlock.text : "",
						partial,
					});
				}

				if (!textStarted) {
					stream.push({
						type: "error",
						reason: "error",
						error: createErrorMessage(model, "Dify returned an empty response.", "error"),
					});
					return;
				}

				const finalMessage = {
					...partial,
					responseId,
					usage,
					stopReason: "stop" as const,
					timestamp: Date.now(),
				};

				stream.push({
					type: "done",
					reason: "stop",
					message: finalMessage,
				});
			} catch (error) {
				const aborted = options?.signal?.aborted;
				const message =
					error instanceof Error ? error.message : aborted ? "Dify request was aborted." : "Dify request failed.";

				stream.push({
					type: "error",
					reason: aborted ? "aborted" : "error",
					error: createErrorMessage(model, message, aborted ? "aborted" : "error"),
				});
			} finally {
				options?.signal?.removeEventListener("abort", abortHandler);
			}
		})();

		return stream;
	};
}

function createOpenAICompatStreamFn(config?: { getAuthToken?: () => string | undefined }) {
	return (model: Model<any>, context: Context, options?: SimpleStreamOptions) => {
		const stream = createAssistantMessageEventStream();

		void (async () => {
			const partial = createPartialMessage(model);
			stream.push({ type: "start", partial });

			let textContentIdx = -1;
			let textStarted = false;
			let usage: Usage = { ...EMPTY_USAGE, cost: { ...EMPTY_USAGE.cost } };
			let responseId: string | undefined;

			const startText = () => {
				if (textStarted) return;
				textContentIdx = partial.content.length;
				partial.content.push({ type: "text", text: "" });
				textStarted = true;
				stream.push({ type: "text_start", contentIndex: textContentIdx, partial });
			};

			const appendText = (delta: string) => {
				if (!delta) return;
				startText();
				const block = partial.content[textContentIdx];
				if (block?.type === "text") {
					block.text += delta;
				}
				stream.push({ type: "text_delta", contentIndex: textContentIdx, delta, partial });
			};

			const abortController = new AbortController();
			const abortHandler = () => abortController.abort();
			options?.signal?.addEventListener("abort", abortHandler);

			try {
				const authToken = config?.getAuthToken?.();
				const response = await fetch(`${getDifyBffBaseUrl()}/llm/chat`, {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
					},
					body: JSON.stringify({
						model: model.id,
						provider: model.provider,
						messages: toOpenAICompatMessages(context),
					}),
					signal: abortController.signal,
				});

				if (!response.ok || !response.body) {
					let message = `Model BFF request failed (${response.status})`;
					try {
						const payload = (await response.json()) as { error?: string };
						message = payload.error || message;
					} catch {
						// Keep fallback.
					}
					stream.push({
						type: "error",
						reason: "error",
						error: createErrorMessage(model, message, "error"),
					});
					return;
				}

				const reader = response.body.getReader();
				const decoder = new TextDecoder();
				let buffer = "";
				let messageEnded = false;

				while (true) {
					const { value, done } = await reader.read();
					if (done) break;
					buffer += decoder.decode(value, { stream: true });
					const { payloads, remainder } = parseSsePayloads(buffer);
					buffer = remainder;

					for (const payload of payloads) {
						if (payload.event === "message") {
							appendText(typeof payload.answer === "string" ? payload.answer : "");
						} else if (payload.event === "message_end") {
							responseId =
								(typeof payload.message_id === "string" && payload.message_id) ||
								(typeof payload.id === "string" && payload.id) ||
								responseId;
							usage = toUsage(payload.metadata?.usage || payload.usage);
							messageEnded = true;
							break;
						} else if (payload.event === "error") {
							stream.push({
								type: "error",
								reason: "error",
								error: createErrorMessage(
									model,
									typeof payload.message === "string" ? payload.message : "Model stream returned an error.",
									"error",
								),
							});
							return;
						}
					}

					if (messageEnded) {
						await reader.cancel();
						break;
					}
				}

				if (textStarted && textContentIdx >= 0) {
					const block = partial.content[textContentIdx];
					stream.push({
						type: "text_end",
						contentIndex: textContentIdx,
						content: block?.type === "text" ? block.text : "",
						partial,
					});
				}

				if (!textStarted) {
					stream.push({
						type: "error",
						reason: "error",
						error: createErrorMessage(model, "Model returned an empty response.", "error"),
					});
					return;
				}

				stream.push({
					type: "done",
					reason: "stop",
					message: {
						...partial,
						responseId,
						usage,
						stopReason: "stop",
						timestamp: Date.now(),
					},
				});
			} catch (error) {
				const aborted = options?.signal?.aborted;
				stream.push({
					type: "error",
					reason: aborted ? "aborted" : "error",
					error: createErrorMessage(
						model,
						error instanceof Error
							? error.message
							: aborted
								? "Model request was aborted."
								: "Model request failed.",
						aborted ? "aborted" : "error",
					),
				});
			} finally {
				options?.signal?.removeEventListener("abort", abortHandler);
			}
		})();

		return stream;
	};
}

export function createHybridStreamFn(config?: {
	baseUrl?: string;
	getConversationId?: () => string | undefined;
	setConversationId?: (conversationId: string) => void;
	getUserId?: () => string;
	getAuthToken?: () => string | undefined;
}) {
	const difyStream = createDifyStreamFn(config);
	const openAICompatStream = createOpenAICompatStreamFn({ getAuthToken: config?.getAuthToken });

	return (model: Model<any>, context: Context, options?: SimpleStreamOptions) => {
		if (model.provider === DIFY_PROVIDER) {
			return difyStream(model, context, options);
		}
		return openAICompatStream(model, context, options);
	};
}
