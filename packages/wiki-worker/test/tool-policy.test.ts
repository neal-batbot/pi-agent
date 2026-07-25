import type { ToolError } from "@wiki-platform/contracts";
import { describe, expect, it } from "vitest";
import { createOutputAccountant, createToolPolicy } from "../src/tool-policy.js";
import { TurnBudget } from "../src/turn-budget.js";

function policy(budget = new TurnBudget(), blocked: { tool: string; error: ToolError }[] = []) {
	return {
		gate: createToolPolicy({
			pinnedCorpusRevision: "sha256:pinned",
			budget,
			onBlocked: (tool, error) => blocked.push({ tool, error }),
		}),
		budget,
		blocked,
	};
}

describe("the agent-level tool gate", () => {
	it("allows a contracted tool", async () => {
		const { gate } = policy();
		expect(await gate({ toolCall: { name: "search_evidence" }, args: { query: "adc" } })).toBeUndefined();
	});

	for (const tool of ["bash", "read", "write", "edit", "grep", "find", "ls"]) {
		it(`blocks Pi's built-in "${tool}" even if it somehow reached the agent`, async () => {
			const { gate } = policy();
			const verdict = await gate({ toolCall: { name: tool }, args: {} });
			expect(verdict?.block).toBe(true);
			expect(verdict?.reason).toContain("TOOL_NOT_PERMITTED");
		});
	}

	it("blocks a tool with no name at all", async () => {
		const { gate } = policy();
		expect((await gate({ toolCall: {}, args: {} }))?.block).toBe(true);
	});

	it("blocks a path that escapes the corpus", async () => {
		const { gate } = policy();
		const verdict = await gate({
			toolCall: { name: "read_evidence_range" },
			args: { path: "../../etc/passwd", startLine: 1, endLine: 2 },
		});
		expect(verdict?.reason).toContain("PATH_REJECTED");
	});

	it("blocks a call pinned to a different corpus revision", async () => {
		const { gate } = policy();
		const verdict = await gate({
			toolCall: { name: "search_evidence" },
			args: { query: "x", corpusRevision: "sha256:other" },
		});
		expect(verdict?.reason).toContain("REVISION_MISMATCH");
	});

	it("blocks once the tool call budget is spent", async () => {
		const budget = new TurnBudget({ toolCallBudget: 2 });
		const { gate } = policy(budget);
		budget.consumeToolCall();
		budget.consumeToolCall();
		const verdict = await gate({ toolCall: { name: "search_wiki" }, args: { query: "x" } });
		expect(verdict?.reason).toContain("TOOL_BUDGET_EXHAUSTED");
	});

	it("blocks once the wall clock is spent", async () => {
		let clock = 0;
		const budget = new TurnBudget({ deadlineMs: 100, now: () => clock });
		const { gate } = policy(budget);
		clock = 200;
		const verdict = await gate({ toolCall: { name: "search_wiki" }, args: { query: "x" } });
		expect(verdict?.reason).toContain("TURN_DEADLINE_EXCEEDED");
	});

	it("reports every refusal so the run trace records it", async () => {
		const blocked: { tool: string; error: ToolError }[] = [];
		const { gate } = policy(new TurnBudget(), blocked);
		await gate({ toolCall: { name: "bash" }, args: { command: "rm -rf /" } });
		expect(blocked).toEqual([{ tool: "bash", error: expect.objectContaining({ code: "TOOL_NOT_PERMITTED" }) }]);
	});
});

describe("the output accountant", () => {
	it("lets results through while the turn has budget", async () => {
		const accountant = createOutputAccountant({ budget: new TurnBudget({ outputBudgetBytes: 1000 }) });
		expect(
			await accountant({ toolCall: { name: "search_evidence" } }, { content: [{ type: "text", text: "small" }] }),
		).toBeUndefined();
	});

	it("replaces an over-budget result rather than truncating it", async () => {
		const budget = new TurnBudget({ outputBudgetBytes: 50 });
		const exceeded: string[] = [];
		const accountant = createOutputAccountant({ budget, onExceeded: (tool) => exceeded.push(tool) });
		const result = await accountant(
			{ toolCall: { name: "search_evidence" } },
			{ content: [{ type: "text", text: "x".repeat(500) }] },
		);
		expect(result?.isError).toBe(true);
		expect(result?.content?.[0].text).toContain("OUTPUT_BUDGET_EXCEEDED");
		expect(exceeded).toEqual(["search_evidence"]);
	});

	it("charges the sum across calls, not each call individually", async () => {
		const budget = new TurnBudget({ outputBudgetBytes: 60 });
		const accountant = createOutputAccountant({ budget });
		const payload = { content: [{ type: "text", text: "x".repeat(20) }] };
		expect(await accountant({ toolCall: { name: "a" } }, payload)).toBeUndefined();
		expect(await accountant({ toolCall: { name: "b" } }, payload)).toBeDefined();
	});

	it("tolerates a result that cannot be serialized", async () => {
		const circular: Record<string, unknown> = {};
		circular.self = circular;
		const accountant = createOutputAccountant({ budget: new TurnBudget({ outputBudgetBytes: 10 }) });
		expect(await accountant({ toolCall: { name: "a" } }, { content: circular })).toBeUndefined();
	});
});
