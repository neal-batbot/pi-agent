import { describe, expect, it } from "vitest";
import { applyWorkbenchActionResult } from "../src/client/workbench-action-state.js";
import type { WorkbenchEvent } from "../src/shared/types.js";

describe("workbench action state", () => {
	it("records completed actions as plugin activity", () => {
		const event = createEvent("new-event");
		const existing = createEvent("old-event");

		expect(
			applyWorkbenchActionResult({
				currentActivityFilter: "all",
				events: [existing],
				result: { status: "completed", event },
			}),
		).toEqual({
			events: [event, existing],
			activityFilter: "plugins",
			error: "",
		});
	});

	it("routes failed actions to errors with audit metadata", () => {
		const existing = createEvent("old-event");

		expect(
			applyWorkbenchActionResult({
				currentActivityFilter: "plugins",
				events: [existing],
				result: { status: "failed", auditTitle: "Plugin action failed", message: "unavailable" },
			}),
		).toEqual({
			events: [existing],
			activityFilter: "errors",
			error: "unavailable",
			audit: {
				title: "Plugin action failed",
				message: "unavailable",
			},
		});
	});

	it("keeps blocked actions out of persisted activity", () => {
		const existing = createEvent("old-event");

		expect(
			applyWorkbenchActionResult({
				currentActivityFilter: "packages",
				events: [existing],
				result: { status: "blocked", message: "Select a session before using a runtime resource." },
			}),
		).toEqual({
			events: [existing],
			activityFilter: "packages",
			error: "Select a session before using a runtime resource.",
		});
	});
});

function createEvent(id: string): WorkbenchEvent {
	return {
		id,
		type: "plugin",
		title: id,
		detail: id,
		createdAt: "2026-05-31T00:00:00.000Z",
	};
}
