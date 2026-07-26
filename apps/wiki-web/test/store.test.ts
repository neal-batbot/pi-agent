import type { WikiRunEvent } from "@wiki-platform/contracts";
import type { SqliteDriver } from "@wiki-platform/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PlatformStore } from "../src/server/store.js";
import { CORPUS_REVISION, createTestStore, seedSession, USER_ID } from "./fixtures.js";

let database: SqliteDriver;
let store: PlatformStore;

beforeEach(async () => {
	({ database, store } = await createTestStore());
});

afterEach(async () => {
	await database.close();
});

describe("session ownership and deletion", () => {
	it("lists only the asking user's sessions", async () => {
		await seedSession(store, USER_ID);
		await seedSession(store, "other-user");
		expect(await store.listSessions(USER_ID)).toHaveLength(1);
	});

	it("refuses another user's session", async () => {
		const theirs = await seedSession(store, "other-user");
		expect(await store.getSession(USER_ID, theirs.id)).toBeUndefined();
		expect(await store.deleteSession(USER_ID, theirs.id, false)).toBe(false);
	});

	it("soft deletes and restores a session", async () => {
		const session = await seedSession(store);
		expect(await store.deleteSession(USER_ID, session.id, false)).toBe(true);
		expect(await store.listSessions(USER_ID)).toEqual([]);
		expect(await store.restoreSession(USER_ID, session.id)).toBe(true);
	});

	it("immediate deletion destroys the conversation", async () => {
		const session = await seedSession(store);
		await store.appendMessage(session.id, "user", "secret question");
		expect(await store.deleteSession(USER_ID, session.id, true)).toBe(true);
		expect(await database.query("SELECT id FROM messages WHERE session_id = $1", [session.id])).toEqual([]);
		expect(await database.query("SELECT id FROM sessions WHERE id = $1", [session.id])).toEqual([]);
	});
});

describe("run events", () => {
	function event(runId: string, seq: number): WikiRunEvent {
		return { type: "text_delta", runId, seq, delta: `d${seq}`, at: "2026-07-25T00:00:00.000Z" };
	}

	async function createRun(): Promise<string> {
		const session = await seedSession(store);
		const messageId = await store.appendMessage(session.id, "user", "q");
		return store.createRun({
			sessionId: session.id,
			userMessageId: messageId,
			corpusRevision: CORPUS_REVISION,
			packVersion: "0.1.0",
		});
	}

	it("replays in sequence order and resumes after a sequence", async () => {
		const runId = await createRun();
		await store.appendRunEvent(event(runId, 2));
		await store.appendRunEvent(event(runId, 0));
		await store.appendRunEvent(event(runId, 1));
		expect((await store.listRunEvents(runId)).map((entry) => entry.seq)).toEqual([0, 1, 2]);
		expect((await store.listRunEvents(runId, 0)).map((entry) => entry.seq)).toEqual([1, 2]);
	});

	it("rejects a duplicate sequence number", async () => {
		const runId = await createRun();
		await store.appendRunEvent(event(runId, 0));
		await expect(store.appendRunEvent(event(runId, 0))).rejects.toThrow();
	});
});

describe("feedback", () => {
	it("keeps one rating per user per run", async () => {
		const session = await seedSession(store);
		const messageId = await store.appendMessage(session.id, "user", "q");
		const runId = await store.createRun({
			sessionId: session.id,
			userMessageId: messageId,
			corpusRevision: CORPUS_REVISION,
			packVersion: "0.1.0",
		});
		await store.recordFeedback(USER_ID, runId, "helpful", "");
		await store.recordFeedback(USER_ID, runId, "not_helpful", "wrong family");
		expect(await database.query("SELECT rating, comment FROM answer_feedback WHERE run_id = $1", [runId])).toEqual([
			{ rating: "not_helpful", comment: "wrong family" },
		]);
	});
});
