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
			title: "Create or select a session",
			description: "Use the left rail to add a project and start a Pi Agent session.",
		});
	});
});
