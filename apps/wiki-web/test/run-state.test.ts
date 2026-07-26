import type { WikiRunEvent } from "@wiki-platform/contracts";
import { describe, expect, it } from "vitest";
import { appendLocalUserMessage, initialChatState, reduceRunEvent, reduceRunEvents } from "../src/client/run-state.js";

const AT = "2026-07-25T00:00:00.000Z";
const stream: WikiRunEvent[] = [
	{ type: "run_start", runId: "r1", seq: 0, sessionId: "s1", at: AT },
	{
		type: "tool_start",
		runId: "r1",
		seq: 1,
		toolCallId: "t1",
		tool: "bash",
		argsSummary: 'command="rg ADC /corpus"',
		at: AT,
	},
	{
		type: "tool_end",
		runId: "r1",
		seq: 2,
		toolCallId: "t1",
		tool: "bash",
		ok: true,
		durationMs: 42,
		truncated: false,
		at: AT,
	},
	{ type: "text_delta", runId: "r1", seq: 3, delta: "结论见 /corpus/a.md:12。", at: AT },
	{
		type: "run_end",
		runId: "r1",
		seq: 4,
		outcome: "completed",
		usage: { inputTokens: 0, outputTokens: 0, costUsd: 0, toolCalls: 1, durationMs: 100 },
		at: AT,
	},
];

describe("reducing a repository investigation", () => {
	it("accumulates the answer and tool activity", () => {
		const state = reduceRunEvents(initialChatState(), stream);
		expect(state.run.answer).toBe("结论见 /corpus/a.md:12。");
		expect(state.run.tools).toEqual([
			{
				toolCallId: "t1",
				tool: "bash",
				argsSummary: 'command="rg ADC /corpus"',
				status: "ok",
				durationMs: 42,
				truncated: false,
			},
		]);
		expect(state.run.streaming).toBe(false);
	});

	it("ignores replayed events", () => {
		const once = reduceRunEvents(initialChatState(), stream);
		expect(reduceRunEvents(once, stream).run.answer).toBe(once.run.answer);
	});

	it("resets when a new run starts", () => {
		const first = reduceRunEvents(initialChatState(), stream);
		const second = reduceRunEvent(first, { type: "run_start", runId: "r2", seq: 0, sessionId: "s1", at: AT });
		expect(second.run.answer).toBe("");
		expect(second.run.runId).toBe("r2");
	});

	it("keeps a failed virtual tool visible", () => {
		let state = reduceRunEvent(initialChatState(), {
			type: "tool_start",
			runId: "r1",
			seq: 0,
			toolCallId: "t1",
			tool: "read",
			argsSummary: "",
			at: AT,
		});
		state = reduceRunEvent(state, {
			type: "tool_end",
			runId: "r1",
			seq: 1,
			toolCallId: "t1",
			tool: "read",
			ok: false,
			durationMs: 5,
			truncated: false,
			at: AT,
		});
		expect(state.run.tools[0].status).toBe("failed");
	});
});

describe("optimistic send", () => {
	it("shows the question immediately", () => {
		const state = appendLocalUserMessage(initialChatState(), "NS800RT1025 有哪些封装？", AT);
		expect(state.messages[0]).toMatchObject({ role: "user", content: "NS800RT1025 有哪些封装？" });
		expect(state.run.streaming).toBe(true);
	});
});
