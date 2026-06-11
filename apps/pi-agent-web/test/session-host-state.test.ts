import { describe, expect, it } from "vitest";
import { getSessionHostEmptyState } from "../src/client/components/session-host-state.js";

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
