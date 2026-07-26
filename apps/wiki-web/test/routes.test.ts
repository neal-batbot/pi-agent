import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { SqliteDriver } from "@wiki-platform/db";
import { seedWikiRepository } from "@wiki-platform/pack-mcu-dsp";
import { GitWikiStore, WikiIndex } from "@wiki-platform/pages";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type AgentRunner, QueueFullError, SessionBusyError, UserBusyError } from "../src/server/agent-host.js";
import { HttpError } from "../src/server/http.js";
import { RateLimiter } from "../src/server/rate-limit.js";
import { allRoutes, type RouteDeps } from "../src/server/routes.js";
import { RunEventBus } from "../src/server/sse.js";
import type { PlatformStore } from "../src/server/store.js";
import {
	type CapturedResponse,
	CORPUS_REVISION,
	createContext,
	createTestStore,
	SPACE_ID,
	seedSession,
	USER_ID,
} from "./fixtures.js";

let scratch: string;
let database: SqliteDriver;
let store: PlatformStore;
let deps: RouteDeps;
let started: { runId: string; sessionId: string; prompt: string }[];

/** An AgentRunner that records what it was asked to run instead of booting Pi. */
function stubHost(overrides: Partial<AgentRunner> = {}): AgentRunner {
	return {
		runningCount: 0,
		capacity: 6,
		metrics: { startedTotal: 0, finishedTotal: 0, failedTotal: 0 },
		admit: () => undefined,
		run: async (input: { runId: string; sessionId: string; prompt: string }) => {
			started.push(input);
		},
		abort: async () => true,
		isSessionBusy: () => false,
		...overrides,
	};
}

async function dispatch(options: Parameters<typeof createContext>[0], authenticated = true): Promise<CapturedResponse> {
	const { context, response } = createContext(options);
	if (authenticated) {
		context.userId = USER_ID;
	}
	for (const route of allRoutes(deps)) {
		if (await route(context)) {
			return response;
		}
	}
	response.writeHead(404).end();
	return response;
}

beforeEach(async () => {
	scratch = await mkdtemp(path.join(tmpdir(), "wiki-routes-"));
	({ database, store } = await createTestStore());
	started = [];

	const seed = seedWikiRepository(path.join(scratch, "wiki"));
	const wikiStore = new GitWikiStore({ repositoryPath: seed.repositoryPath });
	const wikiIndex = new WikiIndex();
	await wikiIndex.rebuildFrom(wikiStore);

	const corpusRoot = path.join(scratch, "corpus");
	await mkdir(path.join(corpusRoot, "NS800RT102x"), { recursive: true });
	await writeFile(
		path.join(corpusRoot, "NS800RT102x", "manual.md"),
		Array.from({ length: 60 }, (_, index) => `line ${index + 1}`).join("\n"),
		"utf8",
	);

	deps = {
		store,
		host: stubHost(),
		bus: new RunEventBus(),
		wikiStore,
		wikiIndex,
		corpusRevision: CORPUS_REVISION,
		corpusRoot,
		knowledgeSpaceId: SPACE_ID,
		models: [
			{ id: "model-flash", label: "Flash" },
			{ id: "model-pro", label: "Pro" },
		],
		authMode: "anonymous",
	};
});

afterEach(async () => {
	await database.close();
	await rm(scratch, { recursive: true, force: true });
});

describe("health", () => {
	it("reports the corpus revision, pack version and runtime capacity", async () => {
		const response = await dispatch({ path: "/api/health" });
		expect(response.status).toBe(200);
		expect(response.json()).toMatchObject({
			ok: true,
			corpusRevision: CORPUS_REVISION,
			domainPack: { id: "novosense-mcu-dsp" },
			runtime: { capacity: 6, runs: { startedTotal: 0, finishedTotal: 0, failedTotal: 0 } },
		});
	});
});

describe("sessions", () => {
	it("creates and lists a session", async () => {
		const created = await dispatch({ path: "/api/sessions", method: "POST", body: { title: "ADC 问题" } });
		expect(created.status).toBe(201);

		const listed = await dispatch({ path: "/api/sessions" });
		expect(listed.json<{ sessions: unknown[] }>().sessions).toHaveLength(1);
	});

	it("returns the session with its messages", async () => {
		const session = await seedSession(store);
		await store.appendMessage(session.id, "user", "问题一");

		const response = await dispatch({ path: `/api/sessions/${session.id}` });
		expect(response.json<{ messages: { content: string }[] }>().messages[0].content).toBe("问题一");
	});

	it("restores the tool trace on its assistant message", async () => {
		const session = await seedSession(store);
		const userMessageId = await store.appendMessage(session.id, "user", "查 ADC");
		const runId = await store.createRun({
			sessionId: session.id,
			userMessageId,
			corpusRevision: CORPUS_REVISION,
			packVersion: "0.1.0",
		});
		await store.appendRunEvent({
			type: "tool_start",
			runId,
			seq: 0,
			toolCallId: "call-1",
			tool: "bash",
			argsSummary: 'command="rg ADC /corpus"',
			displayInput: "rg ADC /corpus",
			at: "2026-07-25T00:00:00.000Z",
		});
		await store.appendRunEvent({
			type: "tool_end",
			runId,
			seq: 1,
			toolCallId: "call-1",
			tool: "bash",
			ok: true,
			durationMs: 0,
			truncated: false,
			outputPreview: "/corpus/manual.md:42:ADC",
			outputTruncated: false,
			at: "2026-07-25T00:00:01.000Z",
		});
		await store.appendMessage(session.id, "assistant", "找到了。", runId);

		const response = await dispatch({ path: `/api/sessions/${session.id}` });
		const assistant = response
			.json<{ messages: { role: string; toolEvents?: { type: string }[] }[] }>()
			.messages.find((message) => message.role === "assistant");
		expect(assistant?.toolEvents?.map((event) => event.type)).toEqual(["tool_start", "tool_end"]);
	});

	it("attributes tool events to the right message when several runs share a session", async () => {
		const session = await seedSession(store);
		for (const [index, tool] of (["bash", "read"] as const).entries()) {
			const userMessageId = await store.appendMessage(session.id, "user", `问题 ${index}`);
			const runId = await store.createRun({
				sessionId: session.id,
				userMessageId,
				corpusRevision: CORPUS_REVISION,
				packVersion: "0.1.0",
			});
			await store.appendRunEvent({
				type: "tool_start",
				runId,
				seq: 0,
				toolCallId: `call-${index}`,
				tool,
				argsSummary: "",
				displayInput: "",
				at: "2026-07-25T00:00:00.000Z",
			});
			await store.appendMessage(session.id, "assistant", `回答 ${index}`, runId);
		}

		const response = await dispatch({ path: `/api/sessions/${session.id}` });
		const assistants = response
			.json<{ messages: { role: string; content: string; toolEvents?: { tool: string }[] }[] }>()
			.messages.filter((message) => message.role === "assistant");
		// Looked up by content: same-millisecond message ids do not guarantee order.
		const toolsFor = (content: string) =>
			assistants.find((message) => message.content === content)?.toolEvents?.map((event) => event.tool);
		expect(toolsFor("回答 0")).toEqual(["bash"]);
		expect(toolsFor("回答 1")).toEqual(["read"]);
	});

	it("renames a session", async () => {
		const session = await seedSession(store);
		const response = await dispatch({
			path: `/api/sessions/${session.id}`,
			method: "PATCH",
			body: { title: "EPWM 死区调查" },
		});
		expect(response.status).toBe(200);
		expect((await store.getSession(USER_ID, session.id))?.title).toBe("EPWM 死区调查");
	});

	it("titles a fresh session from its first question", async () => {
		const created = await dispatch({ path: "/api/sessions", method: "POST", body: {} });
		const sessionId = created.json<{ session: { id: string; title: string } }>().session.id;

		await dispatch({
			path: `/api/sessions/${sessionId}/messages`,
			method: "POST",
			body: { content: "NS800RT1025 的 ADC 采样保持时间怎么配置？这个问题比较长会被截断吗我们看看效果" },
		});

		const title = (await store.getSession(USER_ID, sessionId))?.title ?? "";
		expect(title.startsWith("NS800RT1025 的 ADC 采样保持时间怎么配置？")).toBe(true);
		expect(title.endsWith("…")).toBe(true);
		expect(title.length).toBeLessThanOrEqual(33);

		// A second question must not overwrite the earned title.
		await dispatch({
			path: `/api/sessions/${sessionId}/messages`,
			method: "POST",
			body: { content: "另一个问题" },
		});
		expect((await store.getSession(USER_ID, sessionId))?.title).toBe(title);
	});

	it("404s another user's session rather than revealing that it exists", async () => {
		const theirs = await seedSession(store, "other-user");
		await expect(dispatch({ path: `/api/sessions/${theirs.id}` })).rejects.toBeInstanceOf(HttpError);
	});

	it("soft deletes by default and destroys only when asked", async () => {
		const first = await seedSession(store);
		const soft = await dispatch({ path: `/api/sessions/${first.id}`, method: "DELETE" });
		expect(soft.json()).toEqual({ deleted: true, immediate: false });

		const second = await seedSession(store);
		const hard = await dispatch({ path: `/api/sessions/${second.id}?immediate=true`, method: "DELETE" });
		expect(hard.json()).toEqual({ deleted: true, immediate: true });
	});
});

describe("posting a message", () => {
	it("returns immediately with a run id and an events URL", async () => {
		const session = await seedSession(store);
		const response = await dispatch({
			path: `/api/sessions/${session.id}/messages`,
			method: "POST",
			body: { content: "NS800RT1025 有哪些封装？" },
		});

		expect(response.status).toBe(202);
		const body = response.json<{ runId: string; eventsUrl: string }>();
		expect(body.eventsUrl).toBe(`/api/runs/${body.runId}/events`);
		expect(started).toHaveLength(1);
	});

	it("persists the user message before the turn starts", async () => {
		const session = await seedSession(store);
		await dispatch({ path: `/api/sessions/${session.id}/messages`, method: "POST", body: { content: "hello" } });
		const messages = await store.listMessages(session.id);
		expect(messages).toMatchObject([{ role: "user", content: "hello" }]);
	});

	it("rejects an empty message", async () => {
		const session = await seedSession(store);
		await expect(
			dispatch({ path: `/api/sessions/${session.id}/messages`, method: "POST", body: { content: "   " } }),
		).rejects.toBeInstanceOf(HttpError);
	});

	it("returns 409 when the session already has a run in flight", async () => {
		deps = {
			...deps,
			host: stubHost({
				admit: () => {
					throw new SessionBusyError();
				},
			}),
		};
		const session = await seedSession(store);
		await expect(
			dispatch({ path: `/api/sessions/${session.id}/messages`, method: "POST", body: { content: "hi" } }),
		).rejects.toMatchObject({ status: 409 });
	});

	it("returns 503 rather than silently queueing when the platform is full", async () => {
		deps = {
			...deps,
			host: stubHost({
				admit: () => {
					throw new QueueFullError(6);
				},
			}),
		};
		const session = await seedSession(store);
		await expect(
			dispatch({ path: `/api/sessions/${session.id}/messages`, method: "POST", body: { content: "hi" } }),
		).rejects.toMatchObject({ status: 503 });
	});

	it("returns 429 when the user is at their own concurrent-turn limit", async () => {
		deps = {
			...deps,
			host: stubHost({
				admit: () => {
					throw new UserBusyError(2);
				},
			}),
		};
		const session = await seedSession(store);
		await expect(
			dispatch({ path: `/api/sessions/${session.id}/messages`, method: "POST", body: { content: "hi" } }),
		).rejects.toMatchObject({ status: 429, code: "USER_BUSY" });
	});

	it("rate limits message posting per user", async () => {
		const at = 0;
		deps = {
			...deps,
			limits: {
				messages: new RateLimiter({ capacity: 1, refillPerSecond: 0.01 }, () => at),
				sessions: new RateLimiter({ capacity: 100, refillPerSecond: 1 }, () => at),
			},
		};
		const session = await seedSession(store);
		const first = await dispatch({
			path: `/api/sessions/${session.id}/messages`,
			method: "POST",
			body: { content: "第一问" },
		});
		expect(first.status).toBe(202);

		await expect(
			dispatch({ path: `/api/sessions/${session.id}/messages`, method: "POST", body: { content: "第二问" } }),
		).rejects.toMatchObject({ status: 429, code: "RATE_LIMITED" });
	});

	it("refuses a user whose daily token quota is spent", async () => {
		const session = await seedSession(store);
		const messageId = await store.appendMessage(session.id, "user", "昨天的问题");
		const spentRun = await store.createRun({
			sessionId: session.id,
			userMessageId: messageId,
			corpusRevision: CORPUS_REVISION,
			packVersion: "0.1.0",
		});
		await store.finishRun(spentRun, "completed", {
			inputTokens: 150_000,
			outputTokens: 60_000,
			costUsd: 0.5,
			toolCalls: 3,
			durationMs: 1000,
		});

		await expect(
			dispatch({ path: `/api/sessions/${session.id}/messages`, method: "POST", body: { content: "再问一个" } }),
		).rejects.toMatchObject({ status: 429, code: "QUOTA_EXCEEDED" });
	});
});

describe("runs", () => {
	async function runFor(sessionId: string): Promise<string> {
		const messageId = await store.appendMessage(sessionId, "user", "q");
		return store.createRun({
			sessionId,
			userMessageId: messageId,
			corpusRevision: CORPUS_REVISION,
			packVersion: "0.1.0",
		});
	}

	it("streams a finished run entirely from the durable log and then closes", async () => {
		const session = await seedSession(store);
		const runId = await runFor(session.id);
		await store.appendRunEvent({ type: "text_delta", runId, seq: 0, delta: "hi", at: "2026-07-25T00:00:00.000Z" });
		await store.appendRunEvent({
			type: "run_end",
			runId,
			seq: 1,
			outcome: "completed",
			usage: { inputTokens: 0, outputTokens: 0, costUsd: 0, toolCalls: 0, durationMs: 0 },
			at: "2026-07-25T00:00:00.000Z",
		});

		const response = await dispatch({ path: `/api/runs/${runId}/events` });
		expect(response.sseFrames.map((frame) => frame.event)).toEqual(["text_delta", "run_end"]);
		expect(response.ended).toBe(true);
	});

	it("closes the stream for a terminal run whose log never got a run_end", async () => {
		const session = await seedSession(store);
		const runId = await runFor(session.id);
		await store.appendRunEvent({ type: "text_delta", runId, seq: 0, delta: "部分", at: "2026-07-25T00:00:00.000Z" });
		// A crash left the run finished in the runs table but without a terminal
		// event; the stream must not hang waiting for one.
		await store.finishRun(runId, "error", {
			inputTokens: 0,
			outputTokens: 0,
			costUsd: 0,
			toolCalls: 0,
			durationMs: 0,
		});

		const response = await dispatch({ path: `/api/runs/${runId}/events` });
		expect(response.sseFrames.map((frame) => frame.event)).toEqual(["text_delta"]);
		expect(response.ended).toBe(true);
	});

	it("resumes from Last-Event-ID", async () => {
		const session = await seedSession(store);
		const runId = await runFor(session.id);
		for (const seq of [0, 1, 2]) {
			await store.appendRunEvent({
				type: "text_delta",
				runId,
				seq,
				delta: `d${seq}`,
				at: "2026-07-25T00:00:00.000Z",
			});
		}

		const response = await dispatch({ path: `/api/runs/${runId}/events`, headers: { "last-event-id": "1" } });
		expect(response.sseFrames.map((frame) => frame.id)).toEqual([2]);
	});

	it("refuses to stream another user's run", async () => {
		const theirs = await seedSession(store, "other-user");
		const runId = await runFor(theirs.id);
		await expect(dispatch({ path: `/api/runs/${runId}/events` })).rejects.toBeInstanceOf(HttpError);
	});

	it("records feedback", async () => {
		const session = await seedSession(store);
		const runId = await runFor(session.id);
		const response = await dispatch({
			path: `/api/runs/${runId}/feedback`,
			method: "POST",
			body: { rating: "not_helpful", comment: "wrong family" },
		});
		expect(response.status).toBe(201);
	});

	it("rejects an invented rating", async () => {
		const session = await seedSession(store);
		const runId = await runFor(session.id);
		await expect(
			dispatch({ path: `/api/runs/${runId}/feedback`, method: "POST", body: { rating: "amazing" } }),
		).rejects.toBeInstanceOf(HttpError);
	});
});

describe("attachments", () => {
	it("uploads, lists and deletes an attachment", async () => {
		const session = await seedSession(store);
		const created = await dispatch({
			path: `/api/sessions/${session.id}/attachments`,
			method: "POST",
			body: { filename: "boot.log", content: "EPWM fault at tick 42" },
		});
		expect(created.status).toBe(201);
		const { attachment } = created.json<{ attachment: { id: string; filename: string; sizeBytes: number } }>();
		expect(attachment.filename).toBe("boot.log");

		const listed = await dispatch({ path: `/api/sessions/${session.id}/attachments` });
		expect(listed.json<{ attachments: unknown[] }>().attachments).toHaveLength(1);

		const removed = await dispatch({
			path: `/api/sessions/${session.id}/attachments/${attachment.id}`,
			method: "DELETE",
		});
		expect(removed.json()).toEqual({ deleted: true });
		expect(
			(await dispatch({ path: `/api/sessions/${session.id}/attachments` })).json<{ attachments: unknown[] }>()
				.attachments,
		).toHaveLength(0);
	});

	it("sanitizes hostile filenames into plain basenames", async () => {
		const session = await seedSession(store);
		const created = await dispatch({
			path: `/api/sessions/${session.id}/attachments`,
			method: "POST",
			body: { filename: "../../etc/pass wd$(rm).log", content: "x" },
		});
		expect(created.json<{ attachment: { filename: string } }>().attachment.filename).toBe("pass_wd_rm_.log");
	});

	it("replaces a re-uploaded filename instead of duplicating it", async () => {
		const session = await seedSession(store);
		await dispatch({
			path: `/api/sessions/${session.id}/attachments`,
			method: "POST",
			body: { filename: "regs.txt", content: "old" },
		});
		await dispatch({
			path: `/api/sessions/${session.id}/attachments`,
			method: "POST",
			body: { filename: "regs.txt", content: "new content" },
		});
		const contents = await store.getAttachmentContents(session.id);
		expect(contents).toEqual([{ filename: "regs.txt", content: "new content" }]);
	});

	it("refuses an oversized file and a full session", async () => {
		const session = await seedSession(store);
		await expect(
			dispatch({
				path: `/api/sessions/${session.id}/attachments`,
				method: "POST",
				body: { filename: "big.log", content: "x".repeat(129 * 1024) },
			}),
		).rejects.toMatchObject({ status: 400 });

		for (let index = 0; index < 8; index += 1) {
			await dispatch({
				path: `/api/sessions/${session.id}/attachments`,
				method: "POST",
				body: { filename: `file-${index}.log`, content: "x" },
			});
		}
		await expect(
			dispatch({
				path: `/api/sessions/${session.id}/attachments`,
				method: "POST",
				body: { filename: "one-too-many.log", content: "x" },
			}),
		).rejects.toMatchObject({ status: 400 });
	});

	it("hides another user's attachments behind the session 404", async () => {
		const theirs = await seedSession(store, "other-user");
		await expect(dispatch({ path: `/api/sessions/${theirs.id}/attachments` })).rejects.toBeInstanceOf(HttpError);
	});
});

describe("settings", () => {
	it("returns the model menu, quota and today's usage", async () => {
		const response = await dispatch({ path: "/api/settings" });
		expect(response.status).toBe(200);
		expect(response.json()).toMatchObject({
			account: { userId: USER_ID, authMode: "anonymous" },
			models: { selected: "model-flash", defaultId: "model-flash" },
			quota: { dailyTokenLimit: 200_000 },
			usageToday: { tokens: 0, costUsd: 0 },
		});
	});

	it("saves a model choice and applies it to the next run", async () => {
		const saved = await dispatch({ path: "/api/settings", method: "PUT", body: { modelId: "model-pro" } });
		expect(saved.json()).toMatchObject({ models: { selected: "model-pro" } });

		const session = await seedSession(store);
		await dispatch({ path: `/api/sessions/${session.id}/messages`, method: "POST", body: { content: "问题" } });
		expect(started[0]).toMatchObject({ modelId: "model-pro" });
	});

	it("rejects a model that is not on the menu", async () => {
		await expect(
			dispatch({ path: "/api/settings", method: "PUT", body: { modelId: "gpt-99" } }),
		).rejects.toMatchObject({ status: 400 });
	});

	it("falls back to the default when a saved model leaves the menu", async () => {
		await store.saveUserSettings(USER_ID, { modelId: "retired-model" });
		const response = await dispatch({ path: "/api/settings" });
		expect(response.json()).toMatchObject({ models: { selected: "model-flash" } });
	});
});

describe("wiki proposals", () => {
	const DRAFT = {
		pageId: "concept/tz-trip",
		title: "TZ trip zones",
		template: "concept",
		reviewScopes: ["sdk"],
		sources: ["/corpus/manual.md:1-2"],
		updatedAt: "2026-07-26T00:00:00.000Z",
		body: "## Overview\n\nTrip zones latch faults.\n\n## Sources\n\n- /corpus/manual.md:1-2\n\n## 未验证\n\n- 无",
	};

	async function fileProposal() {
		return store.createWikiProposal({
			title: "TZ trip zones",
			rationale: "run r-1",
			packId: "novosense-mcu-dsp",
			packVersion: "0.1.0",
			corpusRevision: CORPUS_REVISION,
			baseWikiRevision: "rev-0",
			drafts: [DRAFT],
			deletedPageIds: [],
			previousBodies: new Map([[DRAFT.pageId, null]]),
		});
	}

	it("lists a pending proposal with its page count and detail", async () => {
		const proposalId = await fileProposal();

		const listed = await dispatch({ path: "/api/proposals" });
		expect(listed.json<{ proposals: { id: string; pageCount: number }[] }>().proposals).toMatchObject([
			{ id: proposalId, pageCount: 1, status: "pending_review" },
		]);

		const detail = await dispatch({ path: `/api/proposals/${proposalId}` });
		expect(detail.json<{ changes: { pageId: string; kind: string; previousBody: null }[] }>().changes).toMatchObject([
			{ pageId: DRAFT.pageId, kind: "create", previousBody: null },
		]);
	});

	it("publishes the pages on approval and refuses a second decision", async () => {
		const proposalId = await fileProposal();

		const approved = await dispatch({ path: `/api/proposals/${proposalId}/approve`, method: "POST", body: {} });
		expect(approved.json()).toMatchObject({ published: true, committedPageIds: [DRAFT.pageId] });

		const page = await deps.wikiStore.readPage(DRAFT.pageId);
		expect(page.body).toContain("Trip zones latch faults");
		expect(deps.wikiIndex.search("Trip zones")).toContainEqual(expect.objectContaining({ pageId: DRAFT.pageId }));
		expect(await store.countProposals("pending_review")).toBe(0);
		expect(await store.countProposals("published")).toBe(1);

		await expect(
			dispatch({ path: `/api/proposals/${proposalId}/approve`, method: "POST", body: {} }),
		).rejects.toMatchObject({ status: 409 });
	});

	it("keeps the wiki untouched on rejection", async () => {
		const proposalId = await fileProposal();

		const rejected = await dispatch({
			path: `/api/proposals/${proposalId}/reject`,
			method: "POST",
			body: { comment: "来源不足" },
		});
		expect(rejected.json()).toEqual({ rejected: true });

		await expect(deps.wikiStore.readPage(DRAFT.pageId)).rejects.toThrow();
		expect(await store.countProposals("rejected")).toBe(1);
	});
});

describe("corpus excerpts", () => {
	it("returns a window around the cited lines with context", async () => {
		const response = await dispatch({
			path: "/api/corpus/file?path=/corpus/NS800RT102x/manual.md&from=30&to=32",
		});
		expect(response.status).toBe(200);
		const excerpt = response.json<{ startLine: number; citedFrom: number; lines: string[]; totalLines: number }>();
		expect(excerpt.totalLines).toBe(60);
		expect(excerpt.citedFrom).toBe(30);
		expect(excerpt.startLine).toBe(18);
		expect(excerpt.lines[0]).toBe("line 18");
		expect(excerpt.lines.at(-1)).toBe("line 44");
	});

	it("rejects paths that escape the corpus", async () => {
		await expect(
			dispatch({ path: `/api/corpus/file?path=${encodeURIComponent("/corpus/../secret.txt")}` }),
		).rejects.toMatchObject({ status: 400 });
		await expect(dispatch({ path: "/api/corpus/file?path=/wiki/pages/index.md" })).rejects.toMatchObject({
			status: 400,
		});
	});

	it("404s a file the corpus does not contain", async () => {
		await expect(dispatch({ path: "/api/corpus/file?path=/corpus/nope.md" })).rejects.toMatchObject({ status: 404 });
	});
});

describe("wiki", () => {
	it("lists the published pages with the revision they came from", async () => {
		const response = await dispatch({ path: "/api/wiki" });
		const body = response.json<{ revision: { commit: string }; pageIds: string[] }>();
		expect(body.revision.commit).toMatch(/^[0-9a-f]{40}$/);
		expect(body.pageIds).toContain("glossary");
	});

	it("searches the Wiki in Chinese", async () => {
		const response = await dispatch({ path: "/api/wiki/search?q=%E5%86%99%201%20%E6%B8%85%E9%9B%B6" });
		expect(response.json<{ hits: unknown[] }>().hits.length).toBeGreaterThan(0);
	});

	it("reads a nested page id", async () => {
		const response = await dispatch({ path: "/api/wiki/pages/family/ns800rt102x" });
		expect(response.json<{ page: { pageId: string } }>().page.pageId).toBe("family/ns800rt102x");
	});

	it("refuses a page id that tries to escape the pages directory", async () => {
		await expect(dispatch({ path: "/api/wiki/pages/..%2F..%2Fetc%2Fpasswd" })).rejects.toThrow();
	});
});

describe("authorization", () => {
	it("refuses every session route without an authenticated user", async () => {
		await expect(dispatch({ path: "/api/sessions" }, false)).rejects.toMatchObject({ status: 403 });
	});

	it("refuses the wiki without an authenticated user", async () => {
		await expect(dispatch({ path: "/api/wiki" }, false)).rejects.toMatchObject({ status: 403 });
	});
});
