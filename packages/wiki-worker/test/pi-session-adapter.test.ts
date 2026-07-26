import { describe, expect, it } from "vitest";
import {
	installAfterToolCall,
	type PiAfterToolCallContext,
	type PiAfterToolCallResult,
	type PiHookHost,
} from "../src/pi-session-adapter.js";
import { createOutputAccountant } from "../src/tool-policy.js";
import { TurnBudget } from "../src/turn-budget.js";

/** A context shaped the way Pi actually calls the hook: the result rides on it. */
function contextWith(text: string): PiAfterToolCallContext {
	return {
		toolCall: { name: "read" },
		result: { content: [{ type: "text", text }] },
	} as unknown as PiAfterToolCallContext;
}

describe("pi session adapter", () => {
	it("lets a quiet interceptor fall through to the original hook", async () => {
		const calls: string[] = [];
		const agent: PiHookHost = {
			afterToolCall: async () => {
				calls.push("original");
				return undefined;
			},
		};

		installAfterToolCall(agent, async () => {
			calls.push("interceptor");
			return undefined;
		});

		await agent.afterToolCall?.(contextWith("ok"));
		expect(calls).toEqual(["interceptor", "original"]);
	});

	it("skips the original hook when the interceptor overrides the result", async () => {
		const calls: string[] = [];
		const replacement: PiAfterToolCallResult = { isError: true };
		const agent: PiHookHost = {
			afterToolCall: async () => {
				calls.push("original");
				return undefined;
			},
		};

		installAfterToolCall(agent, async () => replacement);

		expect(await agent.afterToolCall?.(contextWith("ok"))).toBe(replacement);
		expect(calls).toEqual([]);
	});

	it("charges the budget from context.result, where Pi actually puts the tool output", async () => {
		// A regression trap: an earlier version read the hook's second parameter as
		// the result — but Pi passes the abort signal there, so nothing was ever
		// charged and the output budget was dead code.
		const budget = new TurnBudget({ outputBudgetBytes: 100 });
		budget.begin();
		const accountant = createOutputAccountant({ budget });
		const agent: PiHookHost = {};

		installAfterToolCall(agent, (context) => accountant(context, context.result ?? {}));

		const small = await agent.afterToolCall?.(contextWith("short"), undefined);
		expect(small).toBeUndefined();

		const huge = (await agent.afterToolCall?.(contextWith("x".repeat(500)), undefined)) as
			| { isError?: boolean; content?: { text: string }[] }
			| undefined;
		expect(huge?.isError).toBe(true);
		expect(huge?.content?.[0]?.text).toContain("OUTPUT_BUDGET_EXCEEDED");
	});
});
