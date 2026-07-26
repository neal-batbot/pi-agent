import { describe, expect, it } from "vitest";
import { applySessionStatusEvent } from "../src/client/session-summary-status.js";
import type { DaemonEvent, SessionSummary } from "../src/shared/types.js";

describe("applySessionStatusEvent", () => {
	it("updates the matching session summary status from daemon events", () => {
		const sessions = [createSession("session-1", "idle"), createSession("session-2", "idle")];

		const next = applySessionStatusEvent(sessions, {
			type: "runtime_started",
			sessionId: "session-2",
			status: "streaming",
		});

		expect(next).toEqual([createSession("session-1", "idle"), createSession("session-2", "streaming")]);
		expect(next).not.toBe(sessions);
	});

	it("keeps the same array when the event is for another session", () => {
		const sessions = [createSession("session-1", "idle")];

		const next = applySessionStatusEvent(sessions, {
			type: "runtime_started",
			sessionId: "session-2",
			status: "streaming",
		});

		expect(next).toBe(sessions);
	});

	it("keeps the same array when the status is unchanged", () => {
		const sessions = [createSession("session-1", "streaming")];

		const next = applySessionStatusEvent(sessions, {
			type: "agent_event",
			sessionId: "session-1",
			status: "streaming",
			event: { type: "message_update" },
		});

		expect(next).toBe(sessions);
	});
});

function createSession(id: string, status: DaemonEvent["status"]): SessionSummary {
	return {
		id,
		workspaceId: "workspace-1",
		title: id,
		path: `/sessions/${id}.jsonl`,
		status,
		updatedAt: "2026-05-31T00:00:00.000Z",
		archived: false,
	};
}
