import { describe, expect, it } from "vitest";
import {
	DEFAULT_EMPTY_COMPOSER_MODEL_LABEL,
	emptyComposerModelLabel,
	getSessionHostEmptyState,
} from "../src/client/components/session-host-state.js";

describe("session host empty state", () => {
	it("shows a loading state while a session is hydrating", () => {
		expect(getSessionHostEmptyState({ selectedSessionTitle: "", isSessionHydrating: true })).toEqual({
			title: "Loading session",
			description: "Hydrating JSONL history.",
		});
	});

	it("shows an empty state when no session is selected", () => {
		expect(getSessionHostEmptyState({ selectedSessionTitle: "", isSessionHydrating: false })).toEqual({
			title: "What can I help with?",
			description: "Start a Pi Agent session in the selected workspace.",
		});
	});
});

describe("empty composer model label", () => {
	it("falls back to the default label when no model is selected", () => {
		expect(emptyComposerModelLabel(undefined)).toBe(DEFAULT_EMPTY_COMPOSER_MODEL_LABEL);
		expect(emptyComposerModelLabel("")).toBe(DEFAULT_EMPTY_COMPOSER_MODEL_LABEL);
	});

	it("shows only the model id from a provider/model key", () => {
		expect(emptyComposerModelLabel("openai-codex/gpt-5.2-codex")).toBe("gpt-5.2-codex");
	});

	it("keeps keys without a provider prefix as-is", () => {
		expect(emptyComposerModelLabel("local-model")).toBe("local-model");
	});

	it("falls back to the full key when the model id segment is empty", () => {
		expect(emptyComposerModelLabel("openai-codex/")).toBe("openai-codex/");
	});
});
