import { describe, expect, it } from "vitest";
import { type ConversationTurn, composePromptWithHistory } from "../src/conversation-history.js";

const HISTORY: ConversationTurn[] = [
	{ role: "user", content: "NS800RT1025 有哪些封装？" },
	{ role: "assistant", content: "LQFP64 和 LQFP48 两种封装。" },
];

describe("composePromptWithHistory", () => {
	it("returns the bare prompt when the session has no history", () => {
		expect(composePromptWithHistory([], "第一个问题")).toBe("第一个问题");
	});

	it("prepends prior turns in order and keeps the new question last", () => {
		const composed = composePromptWithHistory(HISTORY, "那 LQFP48 的引脚数呢？");

		expect(composed.indexOf("NS800RT1025")).toBeLessThan(composed.indexOf("LQFP64"));
		expect(composed.indexOf("LQFP64")).toBeLessThan(composed.indexOf("那 LQFP48 的引脚数呢？"));
		expect(composed).toContain("[用户] NS800RT1025");
		expect(composed).toContain("[回答] LQFP64");
	});

	it("spends the budget from the newest turn backwards", () => {
		const long: ConversationTurn[] = [
			{ role: "user", content: `旧问题 ${"甲".repeat(60)}` },
			{ role: "assistant", content: `旧回答 ${"乙".repeat(60)}` },
			{ role: "user", content: "新问题" },
			{ role: "assistant", content: "新回答" },
		];

		const composed = composePromptWithHistory(long, "追问", 40);

		expect(composed).toContain("新问题");
		expect(composed).toContain("新回答");
		expect(composed).not.toContain("旧问题");
		expect(composed).not.toContain("旧回答");
	});

	it("falls back to the bare prompt when even the newest turn exceeds the budget", () => {
		const oversized: ConversationTurn[] = [{ role: "assistant", content: "长".repeat(100) }];
		expect(composePromptWithHistory(oversized, "问题", 20)).toBe("问题");
	});
});
