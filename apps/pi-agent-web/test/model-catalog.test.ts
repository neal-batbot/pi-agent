import { describe, expect, it } from "vitest";
import { toModelSummaries } from "../src/server/model-catalog.js";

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
});
