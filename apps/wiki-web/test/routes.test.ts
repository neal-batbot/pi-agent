import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { SqliteDriver } from "@wiki-platform/db";
import { seedWikiRepository } from "@wiki-platform/pack-mcu-dsp";
import { GitWikiStore, WikiIndex } from "@wiki-platform/pages";
import type { RetrievalClient } from "@wiki-platform/retrieval-client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type AgentRunner, QueueFullError, SessionBusyError } from "../src/server/agent-host.js";
import { HttpError } from "../src/server/http.js";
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

	deps = {
		store,
		host: stubHost(),
		bus: new RunEventBus(),
		wikiStore,
		wikiIndex,
		retrieval: {} as RetrievalClient,
		corpusRevision: CORPUS_REVISION,
		knowledgeSpaceId: SPACE_ID,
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
			runtime: { capacity: 6 },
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

	it("lists the citations gathered by a run", async () => {
		const session = await seedSession(store);
		const runId = await runFor(session.id);
		const response = await dispatch({ path: `/api/runs/${runId}/citations` });
		expect(response.json()).toEqual({ citations: [] });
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
