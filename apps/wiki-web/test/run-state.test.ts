import type { WikiRunEvent } from "@wiki-platform/contracts";
import { describe, expect, it } from "vitest";
import type { StoredMessage } from "../src/client/api.js";
import {
	appendLocalUserMessage,
	initialChatState,
	reduceRunEvent,
	reduceRunEvents,
	replaceWithStoredMessages,
} from "../src/client/run-state.js";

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
		displayInput: "rg ADC /corpus",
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
		outputPreview: "/corpus/a.md:12:ADC",
		outputTruncated: false,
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
				displayInput: "rg ADC /corpus",
				status: "ok",
				durationMs: 42,
				truncated: false,
				outputPreview: "/corpus/a.md:12:ADC",
				outputTruncated: false,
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
			displayInput: "/corpus/a.md",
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
			outputPreview: "file not found",
			outputTruncated: false,
			at: AT,
		});
		expect(state.run.tools[0].status).toBe("failed");
		expect(state.run.tools[0].outputPreview).toBe("file not found");
	});

	it("replaces streamed content without retaining a duplicate live trace", () => {
		const streamed = reduceRunEvents(initialChatState(), stream);
		const stored: StoredMessage[] = [
			{
				id: "m1",
				role: "assistant",
				content: "持久化回答",
				createdAt: AT,
				toolEvents: [
					{
						type: "tool_start",
						runId: "r1",
						seq: 1,
						toolCallId: "t1",
						tool: "bash",
						argsSummary: 'command="rg ADC /corpus"',
						displayInput: "rg ADC /corpus",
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
						outputPreview: "/corpus/a.md:12:ADC",
						outputTruncated: false,
						at: AT,
					},
				],
			},
		];

		const reloaded = replaceWithStoredMessages(streamed, stored, "r1");

		expect(reloaded.messages).toBe(stored);
		expect(reloaded.run.answer).toBe("");
		expect(reloaded.run.tools).toEqual([]);
		expect(reloaded.run.streaming).toBe(false);
		expect(reloaded.run.runId).toBe("r1");
		expect(reloaded.run.outcome).toBe("completed");
	});

	it("ignores a completed run reload after a newer run starts", () => {
		const first = reduceRunEvents(initialChatState(), stream);
		const second = reduceRunEvent(first, {
			type: "run_start",
			runId: "r2",
			seq: 0,
			sessionId: "s1",
			at: AT,
		});
		const staleMessages: StoredMessage[] = [
			{
				id: "m1",
				role: "assistant",
				content: "第一轮持久化回答",
				createdAt: AT,
			},
		];

		expect(replaceWithStoredMessages(second, staleMessages, "r1")).toBe(second);
		expect(second.run.runId).toBe("r2");
		expect(second.run.streaming).toBe(true);
	});
});

describe("optimistic send", () => {
	it("shows the question immediately", () => {
		const state = appendLocalUserMessage(initialChatState(), "NS800RT1025 有哪些封装？", AT);
		expect(state.messages[0]).toMatchObject({ role: "user", content: "NS800RT1025 有哪些封装？" });
		expect(state.run.streaming).toBe(true);
	});
});
