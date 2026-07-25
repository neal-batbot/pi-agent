import type { EvidenceCitation, WikiRunEvent } from "@wiki-platform/contracts";
import type { SqliteDriver } from "@wiki-platform/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PlatformStore } from "../src/server/store.js";
import { CORPUS_REVISION, createTestStore, SPACE_ID, seedSession, USER_ID } from "./fixtures.js";

let database: SqliteDriver;
let store: PlatformStore;

beforeEach(async () => {
	({ database, store } = await createTestStore());
});

afterEach(async () => {
	await database.close();
});

const target = {
	targetId: "NS800RT1025",
	label: "NS800RT1025 (NS800RT102x)",
	attributes: { family: "NS800RT102x", model: "NS800RT1025" },
	sourceRevision: "V1.0",
	corpusRevision: CORPUS_REVISION,
	confirmed: true,
};

function citation(overrides: Partial<EvidenceCitation> = {}): EvidenceCitation {
	return {
		citationId: "0199a000-0000-7000-8000-00000000c001",
		knowledgeSpaceId: SPACE_ID,
		domainPackId: "novosense-mcu-dsp",
		domainPackVersion: "0.1.0",
		targetContext: target,
		sourceType: "datasheet",
		sourceRevision: "V1.0",
		relativePath: "NS800RT102x/datasheet.md",
		contentHash: "a".repeat(64),
		locator: { kind: "lines", startLine: 296, endLine: 300 },
		boundedExcerpt: "VDD max 3.6 V",
		excerptTruncated: false,
		retrievalToolCallId: "call-1",
		corpusRevision: CORPUS_REVISION,
		createdAt: "2026-07-25T00:00:00.000Z",
		...overrides,
	};
}

describe("session ownership", () => {
	it("lists only the asking user's sessions", async () => {
		await seedSession(store, USER_ID);
		await seedSession(store, "other-user");
		const mine = await store.listSessions(USER_ID);
		expect(mine).toHaveLength(1);
	});

	it("refuses to fetch another user's session by id", async () => {
		const theirs = await seedSession(store, "other-user");
		expect(await store.getSession(USER_ID, theirs.id)).toBeUndefined();
	});

	it("refuses to delete another user's session", async () => {
		const theirs = await seedSession(store, "other-user");
		expect(await store.deleteSession(USER_ID, theirs.id, false)).toBe(false);
		expect(await store.getSession("other-user", theirs.id)).toBeDefined();
	});
});

describe("deletion", () => {
	it("soft delete hides the session but keeps it recoverable", async () => {
		const session = await seedSession(store);
		expect(await store.deleteSession(USER_ID, session.id, false)).toBe(true);
		expect(await store.listSessions(USER_ID)).toEqual([]);
		expect(await store.restoreSession(USER_ID, session.id)).toBe(true);
		expect(await store.listSessions(USER_ID)).toHaveLength(1);
	});

	it("sets a seven-day purge deadline", async () => {
		const session = await seedSession(store);
		await store.deleteSession(USER_ID, session.id, false);
		const row = await database.queryOne<{ deleted_at: string; purge_after_at: string }>(
			"SELECT deleted_at, purge_after_at FROM sessions WHERE id = $1",
			[session.id],
		);
		const gapDays = (Date.parse(row!.purge_after_at) - Date.parse(row!.deleted_at)) / 86_400_000;
		expect(gapDays).toBeCloseTo(7, 5);
	});

	it("immediate deletion destroys the conversation and its citations", async () => {
		const session = await seedSession(store);
		const messageId = await store.appendMessage(session.id, "user", "secret question");
		const runId = await store.createRun({
			sessionId: session.id,
			userMessageId: messageId,
			corpusRevision: CORPUS_REVISION,
			packVersion: "0.1.0",
		});
		await store.appendCitation(runId, session.id, citation());

		expect(await store.deleteSession(USER_ID, session.id, true)).toBe(true);
		expect(await database.query("SELECT id FROM messages WHERE session_id = $1", [session.id])).toEqual([]);
		expect(await database.query("SELECT id FROM evidence_citations WHERE session_id = $1", [session.id])).toEqual([]);
		expect(await database.query("SELECT id FROM sessions WHERE id = $1", [session.id])).toEqual([]);
	});

	it("keeps anonymized maintenance signals after the session is destroyed", async () => {
		const session = await seedSession(store);
		await store.recordSignal(
			{
				kind: "missing_knowledge",
				topic: "adc-trigger-source",
				missingEvidence: ["reference_manual: trigger field"],
				targetContext: target,
			},
			{ packId: "novosense-mcu-dsp", packVersion: "0.1.0", corpusRevision: CORPUS_REVISION },
		);

		await store.deleteSession(USER_ID, session.id, true);

		// The Wiki is built from these; losing them on deletion would mean the
		// knowledge gap silently reappears for the next user.
		expect(await store.countSignals()).toBe(1);
	});
});

describe("maintenance signals", () => {
	const context = { packId: "novosense-mcu-dsp", packVersion: "0.1.0", corpusRevision: CORPUS_REVISION };

	it("folds a duplicate into the existing signal's weight", async () => {
		const draft = {
			kind: "missing_knowledge" as const,
			topic: "adc-trigger",
			missingEvidence: ["x"],
			targetContext: target,
		};
		const first = await store.recordSignal(draft, context);
		const second = await store.recordSignal(draft, context);

		expect(first).toBeDefined();
		expect(second).toBeUndefined();
		expect(await store.countSignals()).toBe(1);
		const row = await database.queryOne<{ weight: number }>("SELECT weight FROM maintenance_signals WHERE id = $1", [
			first!.signalId,
		]);
		expect(row?.weight).toBe(2);
	});

	it("keeps signals about different targets apart", async () => {
		await store.recordSignal(
			{ kind: "missing_knowledge", topic: "adc-trigger", missingEvidence: ["x"], targetContext: target },
			context,
		);
		await store.recordSignal(
			{
				kind: "missing_knowledge",
				topic: "adc-trigger",
				missingEvidence: ["x"],
				targetContext: { ...target, targetId: "NS800RT1135" },
			},
			context,
		);
		expect(await store.countSignals()).toBe(2);
	});

	it("refuses a topic that is actually the user's sentence", async () => {
		const rejected = await store.recordSignal(
			{
				kind: "missing_knowledge",
				topic: "What is the maximum operating voltage of this chip?",
				missingEvidence: ["x"],
			},
			context,
		);
		expect(rejected).toBeUndefined();
		expect(await store.countSignals()).toBe(0);
	});

	it("stores no user id or session id alongside a signal", async () => {
		await store.recordSignal({ kind: "missing_knowledge", topic: "adc-trigger", missingEvidence: ["x"] }, context);
		const row = await database.queryOne<Record<string, unknown>>("SELECT * FROM maintenance_signals LIMIT 1");
		expect(Object.keys(row ?? {})).not.toContain("user_id");
		expect(Object.keys(row ?? {})).not.toContain("session_id");
	});
});

describe("run events", () => {
	function event(runId: string, seq: number): WikiRunEvent {
		return { type: "text_delta", runId, seq, delta: `d${seq}`, at: "2026-07-25T00:00:00.000Z" };
	}

	it("replays in sequence order", async () => {
		const session = await seedSession(store);
		const messageId = await store.appendMessage(session.id, "user", "q");
		const runId = await store.createRun({
			sessionId: session.id,
			userMessageId: messageId,
			corpusRevision: CORPUS_REVISION,
			packVersion: "0.1.0",
		});

		await store.appendRunEvent(event(runId, 2));
		await store.appendRunEvent(event(runId, 0));
		await store.appendRunEvent(event(runId, 1));

		expect((await store.listRunEvents(runId)).map((entry) => entry.seq)).toEqual([0, 1, 2]);
	});

	it("returns only events after the requested sequence", async () => {
		const session = await seedSession(store);
		const messageId = await store.appendMessage(session.id, "user", "q");
		const runId = await store.createRun({
			sessionId: session.id,
			userMessageId: messageId,
			corpusRevision: CORPUS_REVISION,
			packVersion: "0.1.0",
		});
		for (const seq of [0, 1, 2, 3]) {
			await store.appendRunEvent(event(runId, seq));
		}
		expect((await store.listRunEvents(runId, 1)).map((entry) => entry.seq)).toEqual([2, 3]);
	});

	it("rejects a duplicate sequence number rather than corrupting the replay", async () => {
		const session = await seedSession(store);
		const messageId = await store.appendMessage(session.id, "user", "q");
		const runId = await store.createRun({
			sessionId: session.id,
			userMessageId: messageId,
			corpusRevision: CORPUS_REVISION,
			packVersion: "0.1.0",
		});
		await store.appendRunEvent(event(runId, 0));
		await expect(store.appendRunEvent(event(runId, 0))).rejects.toThrow();
	});

	it("reports the next free sequence number", async () => {
		const session = await seedSession(store);
		const messageId = await store.appendMessage(session.id, "user", "q");
		const runId = await store.createRun({
			sessionId: session.id,
			userMessageId: messageId,
			corpusRevision: CORPUS_REVISION,
			packVersion: "0.1.0",
		});
		expect(await store.nextRunEventSeq(runId)).toBe(0);
		await store.appendRunEvent(event(runId, 4));
		expect(await store.nextRunEventSeq(runId)).toBe(5);
	});
});

describe("citations", () => {
	it("round-trips a citation with its locator and hash intact", async () => {
		const session = await seedSession(store);
		const messageId = await store.appendMessage(session.id, "user", "q");
		const runId = await store.createRun({
			sessionId: session.id,
			userMessageId: messageId,
			corpusRevision: CORPUS_REVISION,
			packVersion: "0.1.0",
		});
		await store.appendCitation(runId, session.id, citation());

		const loaded = await store.getCitation(USER_ID, citation().citationId);
		expect(loaded).toEqual(citation());
	});

	it("refuses to hand a citation to a user who does not own its session", async () => {
		const theirs = await seedSession(store, "other-user");
		const messageId = await store.appendMessage(theirs.id, "user", "q");
		const runId = await store.createRun({
			sessionId: theirs.id,
			userMessageId: messageId,
			corpusRevision: CORPUS_REVISION,
			packVersion: "0.1.0",
		});
		await store.appendCitation(runId, theirs.id, citation());

		expect(await store.getCitation(USER_ID, citation().citationId)).toBeUndefined();
	});
});

describe("feedback", () => {
	it("keeps one rating per user per run, replacing an earlier one", async () => {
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

		const rows = await database.query<{ rating: string; comment: string }>(
			"SELECT rating, comment FROM answer_feedback WHERE run_id = $1",
			[runId],
		);
		expect(rows).toEqual([{ rating: "not_helpful", comment: "wrong family" }]);
	});
});
