import { describe, expect, it } from "vitest";
import {
	configuredModelProviders,
	firstConfiguredModelKey,
	modelSelectionKey,
	modelSummaryKey,
	selectedHistoryModelKey,
} from "../src/client/model-selection.js";
import type { ModelSummary } from "../src/shared/types.js";

describe("client model selection helpers", () => {
	it("creates stable model keys from selections and summaries", () => {
		expect(modelSelectionKey({ provider: "openai-codex", id: "gpt-5.3-codex" })).toBe("openai-codex/gpt-5.3-codex");
		expect(modelSelectionKey(undefined)).toBeUndefined();
		expect(modelSummaryKey(createModel("anthropic", "claude-opus-4-7", true))).toBe("anthropic/claude-opus-4-7");
	});

	it("prefers the first configured model while preserving an existing key when none are configured", () => {
		expect(
			firstConfiguredModelKey(
				[createModel("anthropic", "claude-opus-4-7", false), createModel("openai-codex", "gpt-5.3-codex", true)],
				"existing/model",
			),
		).toBe("openai-codex/gpt-5.3-codex");
		expect(firstConfiguredModelKey([createModel("anthropic", "claude-opus-4-7", false)], "existing/model")).toBe(
			"existing/model",
		);
	});

	it("uses hydrated session history model selection when available", () => {
		expect(selectedHistoryModelKey({ provider: "openai-codex", id: "gpt-5.2-codex" }, "existing/model")).toBe(
			"openai-codex/gpt-5.2-codex",
		);
		expect(selectedHistoryModelKey(undefined, "existing/model")).toBe("existing/model");
	});

	it("returns unique configured providers in catalog order", () => {
		expect(
			configuredModelProviders([
				createModel("anthropic", "claude-opus-4-7", true),
				createModel("anthropic", "claude-sonnet-4-7", true),
				createModel("openai-codex", "gpt-5.3-codex", false),
				createModel("openai-codex", "gpt-5.2-codex", true),
			]),
		).toEqual(["anthropic", "openai-codex"]);
	});
});

function createModel(provider: string, id: string, configured: boolean): ModelSummary {
	return {
		provider,
		id,
		name: id,
		contextWindow: 128_000,
		maxTokens: 8_192,
		reasoning: true,
		supportsImages: false,
		configured,
	};
}
