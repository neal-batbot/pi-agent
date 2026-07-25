import type { EvidenceCitation, WikiRunEvent } from "@wiki-platform/contracts";
import { describe, expect, it } from "vitest";
import {
	answerIsEvidenced,
	appendLocalUserMessage,
	initialChatState,
	reduceRunEvent,
	reduceRunEvents,
} from "../src/client/run-state.js";

const AT = "2026-07-25T00:00:00.000Z";

const citation: EvidenceCitation = {
	citationId: "c1",
	knowledgeSpaceId: "space",
	domainPackId: "novosense-mcu-dsp",
	domainPackVersion: "0.1.0",
	targetContext: {
		targetId: "NS800RT1025",
		label: "NS800RT1025",
		attributes: { family: "NS800RT102x" },
		sourceRevision: "V1.0",
		corpusRevision: "rev",
		confirmed: true,
	},
	sourceType: "datasheet",
	sourceRevision: "V1.0",
	relativePath: "a/b.md",
	contentHash: "a".repeat(64),
	locator: { kind: "lines", startLine: 1, endLine: 4 },
	boundedExcerpt: "VDD max 3.6 V",
	excerptTruncated: false,
	retrievalToolCallId: "call-1",
	corpusRevision: "rev",
	createdAt: AT,
};

const stream: WikiRunEvent[] = [
	{ type: "run_start", runId: "r1", seq: 0, sessionId: "s1", at: AT },
	{
		type: "tool_start",
		runId: "r1",
		seq: 1,
		toolCallId: "t1",
		tool: "search_evidence",
		argsSummary: 'query="ADC"',
		at: AT,
	},
	{
		type: "tool_end",
		runId: "r1",
		seq: 2,
		toolCallId: "t1",
		tool: "search_evidence",
		ok: true,
		durationMs: 42,
		truncated: false,
		at: AT,
	},
	{ type: "citation", runId: "r1", seq: 3, citation, at: AT },
	{ type: "text_delta", runId: "r1", seq: 4, delta: "NS800RT1025 ", at: AT },
	{ type: "text_delta", runId: "r1", seq: 5, delta: "有三种封装。", at: AT },
	{
		type: "run_end",
		runId: "r1",
		seq: 6,
		outcome: "completed",
		usage: { inputTokens: 0, outputTokens: 0, costUsd: 0, toolCalls: 1, durationMs: 100 },
		at: AT,
	},
];

describe("reducing a run", () => {
	it("accumulates the answer from deltas", () => {
		const state = reduceRunEvents(initialChatState(), stream);
		expect(state.run.answer).toBe("NS800RT1025 有三种封装。");
		expect(state.run.streaming).toBe(false);
		expect(state.run.outcome).toBe("completed");
	});

	it("tracks tool activity from start to finish", () => {
		const state = reduceRunEvents(initialChatState(), stream);
		expect(state.run.tools).toEqual([
			{
				toolCallId: "t1",
				tool: "search_evidence",
				argsSummary: 'query="ADC"',
				status: "ok",
				durationMs: 42,
				truncated: false,
			},
		]);
	});

	it("collects citations as they arrive, before the answer is finished", () => {
		const partial = reduceRunEvents(initialChatState(), stream.slice(0, 5));
		expect(partial.run.citations).toHaveLength(1);
		expect(partial.run.streaming).toBe(true);
	});

	it("ignores a replayed event it has already applied", () => {
		const once = reduceRunEvents(initialChatState(), stream);
		const twice = reduceRunEvents(once, stream);
		expect(twice.run.answer).toBe(once.run.answer);
		expect(twice.run.citations).toHaveLength(1);
	});

	it("never duplicates a citation delivered twice", () => {
		const state = reduceRunEvents(initialChatState(), [...stream, { ...stream[3], seq: 99 } as WikiRunEvent]);
		expect(state.run.citations).toHaveLength(1);
	});

	it("resets when a new run starts, so a previous answer does not bleed through", () => {
		const first = reduceRunEvents(initialChatState(), stream);
		const second = reduceRunEvent(first, { type: "run_start", runId: "r2", seq: 0, sessionId: "s1", at: AT });
		expect(second.run.answer).toBe("");
		expect(second.run.citations).toEqual([]);
		expect(second.run.runId).toBe("r2");
	});

	it("records a queue position and clears it once text arrives", () => {
		let state = reduceRunEvent(initialChatState(), {
			type: "run_start",
			runId: "r1",
			seq: 0,
			sessionId: "s1",
			at: AT,
		});
		state = reduceRunEvent(state, { type: "queue_update", runId: "r1", seq: 1, position: 3, at: AT });
		expect(state.run.queuePosition).toBe(3);
		state = reduceRunEvent(state, { type: "text_delta", runId: "r1", seq: 2, delta: "hi", at: AT });
		expect(state.run.queuePosition).toBeUndefined();
	});

	it("keeps a failed tool visible rather than dropping it", () => {
		let state = reduceRunEvent(initialChatState(), {
			type: "tool_start",
			runId: "r1",
			seq: 0,
			toolCallId: "t1",
			tool: "read_evidence_range",
			argsSummary: "",
			at: AT,
		});
		state = reduceRunEvent(state, {
			type: "tool_end",
			runId: "r1",
			seq: 1,
			toolCallId: "t1",
			tool: "read_evidence_range",
			ok: false,
			durationMs: 5,
			truncated: false,
			at: AT,
		});
		expect(state.run.tools[0].status).toBe("failed");
	});

	it("captures an unresolved outcome with what was missing", () => {
		const state = reduceRunEvent(initialChatState(), {
			type: "unresolved",
			runId: "r1",
			seq: 0,
			reason: "corpus has no price data",
			missingEvidence: ["datasheet: unit price"],
			at: AT,
		});
		expect(state.run.unresolved).toEqual({
			reason: "corpus has no price data",
			missingEvidence: ["datasheet: unit price"],
		});
	});

	it("captures a target clarification", () => {
		const state = reduceRunEvent(initialChatState(), {
			type: "target_resolution",
			runId: "r1",
			seq: 0,
			resolution: {
				status: "ambiguous",
				candidates: [citation.targetContext],
				question: "Which NS800RT113x model?",
			},
			at: AT,
		});
		expect(state.run.targetResolution?.status).toBe("ambiguous");
	});

	it("captures a run error", () => {
		const state = reduceRunEvent(initialChatState(), {
			type: "run_error",
			runId: "r1",
			seq: 0,
			error: { code: "RETRIEVAL_UNAVAILABLE", message: "down" },
			at: AT,
		});
		expect(state.run.error?.code).toBe("RETRIEVAL_UNAVAILABLE");
	});

	it("tracks the highest sequence number for reconnects", () => {
		expect(reduceRunEvents(initialChatState(), stream).run.lastSeq).toBe(6);
	});
});

describe("optimistic send", () => {
	it("shows the question immediately and starts a fresh run", () => {
		const state = appendLocalUserMessage(initialChatState(), "NS800RT1025 有哪些封装？", AT);
		expect(state.messages).toHaveLength(1);
		expect(state.messages[0].role).toBe("user");
		expect(state.run.streaming).toBe(true);
		expect(state.run.answer).toBe("");
	});
});

describe("answerIsEvidenced", () => {
	it("is true only for a completed answer with citations", () => {
		expect(answerIsEvidenced(reduceRunEvents(initialChatState(), stream).run)).toBe(true);
	});

	it("is false when the run was unresolved", () => {
		const state = reduceRunEvent(reduceRunEvents(initialChatState(), stream), {
			type: "unresolved",
			runId: "r1",
			seq: 7,
			reason: "no evidence",
			missingEvidence: [],
			at: AT,
		});
		expect(answerIsEvidenced(state.run)).toBe(false);
	});

	it("is false when nothing was cited, however fluent the prose", () => {
		const withoutCitations = stream.filter((event) => event.type !== "citation");
		expect(answerIsEvidenced(reduceRunEvents(initialChatState(), withoutCitations).run)).toBe(false);
	});

	it("is false when the run errored", () => {
		const state = reduceRunEvent(reduceRunEvents(initialChatState(), stream), {
			type: "run_error",
			runId: "r1",
			seq: 7,
			error: { code: "RETRIEVAL_UNAVAILABLE", message: "down" },
			at: AT,
		});
		expect(answerIsEvidenced(state.run)).toBe(false);
	});
});
