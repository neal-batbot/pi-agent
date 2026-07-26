import type { SqliteDriver } from "@wiki-platform/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { reconcileInterruptedRuns } from "../src/server/run-reconciler.js";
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

async function interruptedRun(sessionId: string): Promise<string> {
	const messageId = await store.appendMessage(sessionId, "user", "问题");
	const runId = await store.createRun({
		sessionId,
		userMessageId: messageId,
		corpusRevision: CORPUS_REVISION,
		packVersion: "0.1.0",
	});
	await store.markRunStarted(runId);
	return runId;
}

describe("run reconciliation at boot", () => {
	it("closes an interrupted run with a terminal event pair and keeps the partial answer", async () => {
		const session = await seedSession(store);
		const runId = await interruptedRun(session.id);
		await store.appendRunEvent({ type: "text_delta", runId, seq: 0, delta: "部分", at: "2026-07-26T00:00:00.000Z" });
		await store.appendRunEvent({ type: "text_delta", runId, seq: 1, delta: "回答", at: "2026-07-26T00:00:01.000Z" });

		expect(await reconcileInterruptedRuns(store)).toBe(1);

		// The salvaged message owns the answer text, so the delta rows are compacted
		// away; only the terminal pair remains in the log.
		const events = await store.listRunEvents(runId);
		expect(events.map((event) => event.type)).toEqual(["run_error", "run_end"]);
		expect(events.at(-1)).toMatchObject({ type: "run_end", outcome: "error", seq: 3 });

		const run = await store.findRun(USER_ID, runId);
		expect(run?.status).toBe("error");

		const messages = await store.listMessages(session.id);
		const salvaged = messages.find((message) => message.role === "assistant" && message.runId === runId);
		expect(salvaged?.content).toBe("部分回答");
	});

	it("compaction removes only the delta rows, never the tool trace", async () => {
		const session = await seedSession(store);
		const runId = await interruptedRun(session.id);
		await store.appendRunEvent({ type: "text_delta", runId, seq: 0, delta: "文", at: "2026-07-26T00:00:00.000Z" });
		await store.appendRunEvent({
			type: "tool_start",
			runId,
			seq: 1,
			toolCallId: "call-1",
			tool: "bash",
			argsSummary: "",
			displayInput: "",
			at: "2026-07-26T00:00:01.000Z",
		});

		await store.compactRunEvents(runId);

		expect((await store.listRunEvents(runId)).map((event) => event.type)).toEqual(["tool_start"]);
	});

	it("leaves finished runs alone and is idempotent", async () => {
		const session = await seedSession(store);
		const runId = await interruptedRun(session.id);

		expect(await reconcileInterruptedRuns(store)).toBe(1);
		expect(await reconcileInterruptedRuns(store)).toBe(0);

		const events = await store.listRunEvents(runId);
		expect(events.filter((event) => event.type === "run_end")).toHaveLength(1);
		// No streamed text means no salvaged message either.
		const messages = await store.listMessages(session.id);
		expect(messages.filter((message) => message.role === "assistant")).toHaveLength(0);
	});
});
