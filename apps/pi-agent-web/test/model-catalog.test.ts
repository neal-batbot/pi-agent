import { describe, expect, it } from "vitest";
import { readModelSelection, toModelSummaries } from "../src/server/model-catalog.js";

describe("model catalog", () => {
	it("maps registry models into UI summaries", () => {
		const summaries = toModelSummaries(
			[
				{
					provider: "anthropic",
					id: "claude-opus-4-7",
					name: "Claude Opus",
					contextWindow: 200000,
					maxTokens: 32000,
					reasoning: true,
					input: ["text", "image"],
				},
			],
			(model) => model.provider === "anthropic",
		);

		expect(summaries).toEqual([
			{
				provider: "anthropic",
				id: "claude-opus-4-7",
				name: "Claude Opus",
				contextWindow: 200000,
				maxTokens: 32000,
				reasoning: true,
				supportsImages: true,
				configured: true,
			},
		]);
	});

	it("validates model selection requests against the current catalog", () => {
		const models = [
			{
				provider: "openai-codex",
				id: "gpt-5.3-codex",
				name: "GPT 5.3 Codex",
				contextWindow: 128000,
				maxTokens: 8192,
				reasoning: true,
				supportsImages: false,
				configured: true,
			},
		];

		expect(readModelSelection({ provider: " openai-codex ", id: " gpt-5.3-codex " }, models)).toEqual({
			provider: "openai-codex",
			id: "gpt-5.3-codex",
		});
		expect(readModelSelection({ provider: "", id: "gpt-5.3-codex" }, models)).toBeUndefined();
		expect(readModelSelection({ provider: "openai-codex", id: "missing" }, models)).toBeUndefined();
	});
});
