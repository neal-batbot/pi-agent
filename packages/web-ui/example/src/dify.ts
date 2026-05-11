/// <reference types="vite/client" />

import type { AssistantMessage, Context, Model, SimpleStreamOptions, Usage } from "../../../ai/dist/types.js";
import { createAssistantMessageEventStream } from "../../../ai/dist/utils/event-stream.js";

/** Upstream Dify app URL (metadata only; chat traffic goes through the local BFF). */
export const DIFY_BASE_URL = "http://156.224.28.114/v1";
export const DIFY_PROVIDER = "dify";
export const DIFY_API = "dify-chatflow";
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

function formatNodeProgressLine(payload: DifyEventPayload): string {
	const title = typeof payload.title === "string" ? payload.title : "Step";
	const rawStatus = payload.status;
	const status = typeof rawStatus === "string" ? rawStatus : typeof rawStatus === "number" ? String(rawStatus) : "";

	if (status === "started") {
		return `[Workflow started]\n`;
	}

	if (status === "running") {
		const kind = typeof payload.node_type === "string" ? payload.node_type : "";
		const suffix = kind ? ` (${kind})` : "";
		return `[Running] ${title}${suffix}\n`;
	}

	if (status === "succeeded" || status === "failed") {
		const elapsedSec =
			typeof payload.elapsed === "number" && Number.isFinite(payload.elapsed) ? payload.elapsed : undefined;
		const timePart = elapsedSec !== undefined ? ` ${elapsedSec.toFixed(2)}s` : "";
		const tag = status === "failed" ? "Failed" : "Done";
		return `[${tag}${timePart}] ${title}\n`;
	}

	return `[${status}] ${title}\n`;
}

function createErrorMessage(model: Model<any>, message: string, reason: "error" | "aborted") {
	return {
		...createPartialMessage(model),
		stopReason: reason,
		errorMessage: message,
	};
}

async function stopDifyTask(baseUrl: string, taskId: string, user: string) {
	try {
		await fetch(`${baseUrl}/stop`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ task_id: taskId, user }),
		});
	} catch (error) {
		console.warn("Failed to stop Dify task:", error);
	}
}

async function fetchDifyMessageAnswer(
	baseUrl: string,
	conversationId: string,
	user: string,
	responseId?: string,
): Promise<string | undefined> {
	try {
		const url = new URL(`${baseUrl}/messages`, window.location.href);
		url.searchParams.set("conversation_id", conversationId);
		url.searchParams.set("user", user);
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
					void stopDifyTask(baseUrl, taskId, user);
				}
			};

			options?.signal?.addEventListener("abort", abortHandler, { once: true });

			try {
				const response = await fetch(`${baseUrl}/chat`, {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
					},
					body: JSON.stringify({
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

						if (payload.event === "node_progress") {
							ensureThinkingStarted();
							const line = formatNodeProgressLine(payload);
							const block = partial.content[thinkingContentIndex];
							if (block?.type === "thinking") {
								block.thinking += line;
							}
							stream.push({
								type: "thinking_delta",
								contentIndex: thinkingContentIndex,
								delta: line,
								partial,
							});
							const workflowDone =
								payload.title === "Workflow" && (payload.status === "succeeded" || payload.status === "failed");
							if (workflowDone) {
								endThinkingIfOpen();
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
