import { isWikiRunEvent } from "@wiki-platform/contracts";
import { describe, expect, it } from "vitest";
import { EventNormalizer, summarizeArgs } from "../src/event-normalizer.js";

function normalizer() {
	return new EventNormalizer({ runId: "run-1", sessionId: "session-1", now: () => "2026-07-25T00:00:00.000Z" });
}

describe("sequence numbers", () => {
	it("are monotonic across every emitted event, which is what SSE resumption relies on", () => {
		const events = normalizerSequence();
		expect(events.map((event) => event.seq)).toEqual([0, 1, 2, 3]);
	});

	it("are not consumed by an event that is dropped", () => {
		const subject = normalizer();
		subject.runStart();
		expect(subject.fromAgentEvent({ type: "turn_start" })).toBeUndefined();
		expect(subject.runEnd("completed").seq).toBe(1);
	});
});

describe("what reaches the browser", () => {
	it("forwards visible assistant text", () => {
		const event = normalizer().fromAgentEvent({
			type: "message_update",
			assistantMessageEvent: { type: "text_delta", delta: "Hello" },
		});
		expect(event).toMatchObject({ type: "text_delta", delta: "Hello" });
	});

	it("drops hidden model reasoning", () => {
		expect(
			normalizer().fromAgentEvent({
				type: "message_update",
				assistantMessageEvent: { type: "thinking_delta", delta: "secret" },
			}),
		).toBeUndefined();
	});

	it("drops provider and lifecycle internals", () => {
		const subject = normalizer();
		for (const type of [
			"agent_start",
			"agent_end",
			"turn_start",
			"turn_end",
			"compaction_start",
			"auto_retry_start",
			"session_info_changed",
		]) {
			expect(subject.fromAgentEvent({ type })).toBeUndefined();
		}
	});

	it("drops an unrecognised upstream event rather than forwarding it blind", () => {
		expect(normalizer().fromAgentEvent({ type: "some_future_pi_event", payload: { secret: true } })).toBeUndefined();
	});

	it("ignores malformed input", () => {
		const subject = normalizer();
		expect(subject.fromAgentEvent(undefined)).toBeUndefined();
		expect(subject.fromAgentEvent("string")).toBeUndefined();
		expect(subject.fromAgentEvent({ type: "message_update" })).toBeUndefined();
	});

	it("translates tool execution boundaries", () => {
		const subject = normalizer();
		const start = subject.fromAgentEvent({
			type: "tool_execution_start",
			toolCallId: "c1",
			toolName: "bash",
			args: { command: "rg ADC /corpus" },
		});
		expect(start).toMatchObject({
			type: "tool_start",
			toolCallId: "c1",
			tool: "bash",
			argsSummary: 'command="rg ADC /corpus"',
			displayInput: "rg ADC /corpus",
		});

		const end = subject.fromAgentEvent({
			type: "tool_execution_end",
			toolCallId: "c1",
			toolName: "bash",
			result: { content: [{ type: "text", text: "/corpus/manual.md:42:ADC" }], details: { exitCode: 0 } },
		});
		expect(end).toMatchObject({
			type: "tool_end",
			ok: true,
			outputPreview: "/corpus/manual.md:42:ADC",
			outputTruncated: false,
		});
	});

	it("never forwards Wiki draft bodies or edit replacement text", () => {
		const subject = normalizer();
		const write = subject.fromAgentEvent({
			type: "tool_execution_start",
			toolCallId: "w1",
			toolName: "write",
			args: { path: "/wiki/pages/adc.md", content: "private draft body" },
		});
		const edit = subject.fromAgentEvent({
			type: "tool_execution_start",
			toolCallId: "e1",
			toolName: "edit",
			args: { path: "/wiki/pages/adc.md", oldText: "secret old", newText: "secret new" },
		});

		expect(write).toMatchObject({ displayInput: "/wiki/pages/adc.md · 18 bytes" });
		expect(edit).toMatchObject({ displayInput: "/wiki/pages/adc.md · exact replacement" });
		expect(JSON.stringify([write, edit])).not.toContain("private draft body");
		expect(JSON.stringify([write, edit])).not.toContain("secret");
	});

	it("marks a failed tool execution", () => {
		const event = normalizer().fromAgentEvent({
			type: "tool_execution_end",
			toolCallId: "c1",
			toolName: "x",
			isError: true,
		});
		expect(event).toMatchObject({ type: "tool_end", ok: false });
	});

	it("produces events that satisfy the platform contract", () => {
		expect(normalizerSequence().every(isWikiRunEvent)).toBe(true);
	});
});

describe("summarizeArgs", () => {
	it("renders arguments compactly", () => {
		expect(summarizeArgs({ query: "ADC", limit: 5 })).toBe('query="ADC", limit=5');
	});

	it("clips a long argument list", () => {
		const summary = summarizeArgs({ query: "x".repeat(500) }, 40);
		expect(summary).toHaveLength(40);
		expect(summary.endsWith("…")).toBe(true);
	});

	it("tolerates a non-object", () => {
		expect(summarizeArgs(undefined)).toBe("");
	});
});

function normalizerSequence() {
	const subject = normalizer();
	return [
		subject.runStart(),
		subject.fromAgentEvent({ type: "tool_execution_start", toolCallId: "c1", toolName: "read", args: {} }),
		subject.fromAgentEvent({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "hi" } }),
		subject.runEnd("completed"),
	].filter((event) => event !== undefined);
}

describe("provider failures", () => {
	it("lifts a failed assistant message into a run error, not a quiet message_end", () => {
		const subject = normalizer();
		const event = subject.fromAgentEvent({
			type: "message_end",
			message: { role: "assistant", stopReason: "error", errorMessage: "401 invalid x-api-key" },
		});
		expect(event).toMatchObject({
			type: "run_error",
			error: { code: "INVALID_REQUEST", message: "401 invalid x-api-key" },
		});
		expect(subject.hadProviderError).toBe(true);
	});

	it("supplies a message when the provider gave none", () => {
		const event = normalizer().fromAgentEvent({
			type: "message_end",
			message: { role: "assistant", stopReason: "error" },
		});
		expect(event).toMatchObject({ type: "run_error" });
	});

	it("leaves a normal message_end alone", () => {
		const subject = normalizer();
		const event = subject.fromAgentEvent({
			type: "message_end",
			messageId: "m1",
			message: { role: "assistant", stopReason: "stop" },
		});
		expect(event).toMatchObject({ type: "message_end", messageId: "m1" });
		expect(subject.hadProviderError).toBe(false);
	});
});

describe("usage accounting", () => {
	const usage = {
		input: 1200,
		output: 340,
		cacheRead: 800,
		cacheWrite: 0,
		totalTokens: 2340,
		cost: { total: 0.0042 },
	};

	it("reads the provider's own numbers rather than estimating", () => {
		const subject = normalizer();
		subject.fromAgentEvent({ type: "message_end", message: { role: "assistant", stopReason: "stop", usage } });
		expect(subject.accumulatedUsage).toEqual({ inputTokens: 2000, outputTokens: 340, costUsd: 0.0042 });
	});

	it("sums across the several messages of a tool loop", () => {
		const subject = normalizer();
		subject.fromAgentEvent({ type: "message_end", message: { role: "assistant", stopReason: "toolUse", usage } });
		subject.fromAgentEvent({ type: "message_end", message: { role: "assistant", stopReason: "stop", usage } });
		expect(subject.accumulatedUsage.outputTokens).toBe(680);
		expect(subject.accumulatedUsage.costUsd).toBeCloseTo(0.0084, 6);
	});

	it("still bills a turn that ended in a provider error", () => {
		const subject = normalizer();
		subject.fromAgentEvent({
			type: "message_end",
			message: { role: "assistant", stopReason: "error", errorMessage: "429", usage },
		});
		expect(subject.accumulatedUsage.inputTokens).toBe(2000);
	});

	it("tolerates a provider that reports no usage", () => {
		const subject = normalizer();
		subject.fromAgentEvent({ type: "message_end", message: { role: "assistant", stopReason: "stop" } });
		expect(subject.accumulatedUsage).toEqual({ inputTokens: 0, outputTokens: 0, costUsd: 0 });
	});
});
