import { describe, expect, it } from "vitest";
import { DEFAULT_OUTPUT_BUDGET_BYTES, DEFAULT_TURN_DEADLINE_MS, TurnBudget } from "../src/turn-budget.js";

function clockFrom(start = 0) {
	let current = start;
	return {
		now: () => current,
		advance: (ms: number) => {
			current += ms;
		},
	};
}

describe("defaults match the design's launch safeguards", () => {
	it("allows 120 seconds and 256 KiB of tool output", () => {
		expect(DEFAULT_TURN_DEADLINE_MS).toBe(120_000);
		expect(DEFAULT_OUTPUT_BUDGET_BYTES).toBe(256 * 1024);
	});
});

describe("tool call metrics", () => {
	it("counts calls without imposing a limit", () => {
		const budget = new TurnBudget();
		for (let index = 0; index < 100; index += 1) {
			budget.consumeToolCall();
		}
		expect(budget.toolCallsUsed).toBe(100);
	});

	it("resets at the start of each turn", () => {
		const budget = new TurnBudget();
		budget.consumeToolCall();
		budget.begin();
		expect(budget.toolCallsUsed).toBe(0);
	});
});

describe("wall clock", () => {
	it("reports the remaining time", () => {
		const clock = clockFrom();
		const budget = new TurnBudget({ deadlineMs: 1000, now: clock.now });
		clock.advance(400);
		expect(budget.remainingMs()).toBe(600);
		expect(budget.expired()).toBe(false);
	});

	it("expires once the deadline passes and never reports negative time", () => {
		const clock = clockFrom();
		const budget = new TurnBudget({ deadlineMs: 1000, now: clock.now });
		clock.advance(1500);
		expect(budget.remainingMs()).toBe(0);
		expect(budget.expired()).toBe(true);
	});

	it("restarts the clock on begin", () => {
		const clock = clockFrom();
		const budget = new TurnBudget({ deadlineMs: 1000, now: clock.now });
		clock.advance(1500);
		budget.begin();
		expect(budget.expired()).toBe(false);
	});

	it("reports elapsed time for the run record", () => {
		const clock = clockFrom();
		const budget = new TurnBudget({ now: clock.now });
		clock.advance(250);
		expect(budget.elapsedMs()).toBe(250);
	});
});

describe("output budget", () => {
	it("accumulates across tool calls, which is what actually fills a context window", () => {
		const budget = new TurnBudget({ outputBudgetBytes: 100 });
		expect(budget.consumeOutput(60)).toBe(true);
		expect(budget.consumeOutput(30)).toBe(true);
		expect(budget.consumeOutput(30)).toBe(false);
		expect(budget.outputExhausted()).toBe(true);
	});

	it("treats exactly the budget as within it", () => {
		const budget = new TurnBudget({ outputBudgetBytes: 100 });
		expect(budget.consumeOutput(100)).toBe(true);
		expect(budget.outputExhausted()).toBe(false);
	});

	it("reports a snapshot for run metrics", () => {
		const clock = clockFrom();
		const budget = new TurnBudget({ deadlineMs: 1000, outputBudgetBytes: 50, now: clock.now });
		budget.consumeToolCall();
		budget.consumeOutput(10);
		clock.advance(100);
		expect(budget.snapshot()).toEqual({
			toolCallsUsed: 1,
			remainingMs: 900,
			outputBytesUsed: 10,
			outputBudgetBytes: 50,
		});
	});
});
