import { describe, expect, it } from "vitest";
import {
	createClientErrorWorkbenchEvent,
	errorMessage,
	mergeWorkbenchEvents,
	persistClientWorkbenchEvent,
} from "../src/client/workbench-audit.js";
import type { WorkbenchEvent } from "../src/shared/types.js";

describe("client workbench audit helpers", () => {
	it("creates stable client error events from unknown errors", () => {
		expect(errorMessage(new Error("package unavailable"))).toBe("package unavailable");
		expect(errorMessage("plain failure")).toBe("plain failure");

		expect(createClientErrorWorkbenchEvent("Package action failed", new Error("package unavailable"), "now")).toEqual(
			{
				id: "client-error-Package action failed-package unavailable",
				type: "error",
				title: "Package action failed",
				detail: "package unavailable",
				createdAt: "now",
			},
		);
	});

	it("merges persisted events without dropping current client audit rows", () => {
		const client = createWorkbenchEvent("client-error-one", "error");
		const duplicate = createWorkbenchEvent("client-error-one", "error");
		const persisted = createWorkbenchEvent("persisted-one", "package");

		expect(mergeWorkbenchEvents([client], [duplicate, persisted])).toEqual([client, persisted]);
	});

	it("posts client audit events to the scoped workspace activity endpoint", async () => {
		const calls: Array<{ path: string; init?: RequestInit }> = [];
		const event = createClientErrorWorkbenchEvent("Session stop failed", "stop unavailable", "now");

		await persistClientWorkbenchEvent({
			event,
			sessionId: "session-1",
			workspaceId: "workspace/one",
			post: async (path, init) => {
				calls.push({ path, init });
				return { event };
			},
		});

		expect(calls).toEqual([
			{
				path: "/api/workspaces/workspace%2Fone/activity",
				init: {
					method: "POST",
					body: JSON.stringify({
						id: event.id,
						type: "error",
						title: "Session stop failed",
						detail: "stop unavailable",
						sessionId: "session-1",
					}),
				},
			},
		]);
	});
});

function createWorkbenchEvent(id: string, type: WorkbenchEvent["type"]): WorkbenchEvent {
	return {
		id,
		type,
		title: id,
		detail: id,
		createdAt: "now",
	};
}
