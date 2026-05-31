import { describe, expect, it } from "vitest";
import { applyRemoteDaemonEventState } from "../src/client/remote-daemon-event-state.js";
import type { DaemonEvent, ExtensionUiRequest, SessionSummary } from "../src/shared/types.js";

describe("applyRemoteDaemonEventState", () => {
	it("opens extension UI requests with the default response value", () => {
		const request: ExtensionUiRequest = {
			id: "request-1",
			sessionId: "session-1",
			kind: "select",
			status: "pending",
			createdAt: 1,
			payload: { options: ["Approve", "Reject"] },
		};

		expect(
			applyRemoteDaemonEventState({
				currentEvents: [],
				currentExtensionUiValue: "",
				event: {
					type: "extension_ui_request",
					sessionId: "session-1",
					request,
					status: "streaming",
				},
				sessions: [createSession("session-1", "idle")],
			}),
		).toEqual({
			extensionUiRequest: request,
			extensionUiValue: "Approve",
			events: [
				{
					type: "extension_ui_request",
					sessionId: "session-1",
					request,
					status: "streaming",
				},
			],
			sessions: [createSession("session-1", "streaming")],
		});
	});

	it("keeps prior extension UI state for normal daemon events", () => {
		const request: ExtensionUiRequest = {
			id: "request-1",
			sessionId: "session-1",
			kind: "input",
			status: "pending",
			createdAt: 1,
		};

		const result = applyRemoteDaemonEventState({
			currentEvents: [],
			currentExtensionUiRequest: request,
			currentExtensionUiValue: "typed value",
			event: { type: "runtime_idle", sessionId: "session-1", status: "idle" },
			sessions: [createSession("session-1", "streaming")],
		});

		expect(result.extensionUiRequest).toBe(request);
		expect(result.extensionUiValue).toBe("typed value");
		expect(result.sessions).toEqual([createSession("session-1", "idle")]);
	});

	it("keeps only the most recent 240 daemon events", () => {
		const previous = Array.from(
			{ length: 240 },
			(_, index): DaemonEvent => ({
				type: "runtime_idle",
				sessionId: `session-${index}`,
				status: "idle",
			}),
		);

		const result = applyRemoteDaemonEventState({
			currentEvents: previous,
			currentExtensionUiValue: "",
			event: { type: "runtime_started", sessionId: "session-new", status: "streaming" },
			sessions: [],
		});

		expect(result.events).toHaveLength(240);
		expect(result.events[0]).toEqual({ type: "runtime_idle", sessionId: "session-1", status: "idle" });
		expect(result.events.at(-1)).toEqual({ type: "runtime_started", sessionId: "session-new", status: "streaming" });
	});
});

function createSession(id: string, status: DaemonEvent["status"]): SessionSummary {
	return {
		id,
		workspaceId: "workspace-1",
		title: id,
		path: `/sessions/${id}.jsonl`,
		status,
		updatedAt: "2026-06-01T00:00:00.000Z",
		archived: false,
	};
}
