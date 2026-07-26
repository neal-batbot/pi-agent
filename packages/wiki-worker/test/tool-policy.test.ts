import { describe, expect, it } from "vitest";
import { createOutputAccountant } from "../src/tool-policy.js";
import { TurnBudget } from "../src/turn-budget.js";

describe("the output accountant", () => {
	it("lets results through while the turn has budget", async () => {
		const accountant = createOutputAccountant({ budget: new TurnBudget({ outputBudgetBytes: 1000 }) });
		expect(
			await accountant({ toolCall: { name: "bash" } }, { content: [{ type: "text", text: "small" }] }),
		).toBeUndefined();
	});

	it("replaces an over-budget result rather than truncating it", async () => {
		const budget = new TurnBudget({ outputBudgetBytes: 50 });
		const exceeded: string[] = [];
		const accountant = createOutputAccountant({ budget, onExceeded: (tool) => exceeded.push(tool) });
		const result = await accountant(
			{ toolCall: { name: "read" } },
			{ content: [{ type: "text", text: "x".repeat(500) }] },
		);
		expect(result?.isError).toBe(true);
		expect(result?.content?.[0].text).toContain("OUTPUT_BUDGET_EXCEEDED");
		expect(exceeded).toEqual(["read"]);
	});

	it("charges the sum across calls, not each call individually", async () => {
		const budget = new TurnBudget({ outputBudgetBytes: 60 });
		const accountant = createOutputAccountant({ budget });
		const payload = { content: [{ type: "text", text: "x".repeat(20) }] };
		expect(await accountant({ toolCall: { name: "bash" } }, payload)).toBeUndefined();
		expect(await accountant({ toolCall: { name: "read" } }, payload)).toBeDefined();
	});

	it("tolerates a result that cannot be serialized", async () => {
		const circular: Record<string, unknown> = {};
		circular.self = circular;
		const accountant = createOutputAccountant({ budget: new TurnBudget({ outputBudgetBytes: 10 }) });
		expect(await accountant({ toolCall: { name: "bash" } }, { content: circular })).toBeUndefined();
	});
});
