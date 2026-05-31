import { describe, expect, it } from "vitest";
import {
	getActivityEvents,
	getAgentPayload,
	getArtifactDaemonDetail,
	getTerminalEvents,
	isArtifactDaemonEvent,
	matchesActivityFilter,
} from "../src/client/workbench-event-view.js";
import type { DaemonEvent } from "../src/shared/types.js";

describe("workbench event view helpers", () => {
	it("normalizes agent event payloads", () => {
		expect(
			getAgentPayload(
				agentEvent({
					type: "tool_execution_start",
					tool_name: "bash",
					command: "npm run check",
					message: {
						role: "assistant",
						content: [{ type: "text", text: "Running checks" }],
						model: "gpt-5.2-codex",
						provider: "openai-codex",
					},
				}),
			),
		).toEqual({
			type: "tool_execution_start",
			name: undefined,
			toolName: "bash",
			command: "npm run check",
			path: undefined,
			args: undefined,
			arguments: undefined,
			result: undefined,
			message: {
				role: "assistant",
				content: [{ type: "text", text: "Running checks" }],
				model: "gpt-5.2-codex",
				provider: "openai-codex",
			},
		});
	});

	it("classifies activity filter matches", () => {
		expect(matchesActivityFilter(promptQueued(), "messages")).toBe(true);
		expect(matchesActivityFilter(runtimeError(), "errors")).toBe(true);
		expect(matchesActivityFilter(agentEvent({ type: "message_update" }), "messages")).toBe(true);
		expect(
			matchesActivityFilter(
				agentEvent({ type: "tool_execution_start", toolName: "write", path: "demo.ts" }),
				"files",
			),
		).toBe(true);
		expect(
			matchesActivityFilter(
				agentEvent({ type: "tool_execution_start", toolName: "bash", command: "pwd" }),
				"terminal",
			),
		).toBe(true);
		expect(
			matchesActivityFilter(agentEvent({ type: "tool_execution_start", toolName: "artifacts" }), "artifacts"),
		).toBe(true);
	});

	it("returns bounded activity and terminal event views", () => {
		const events = [
			promptQueued(),
			agentEvent({ type: "tool_execution_start", toolName: "bash", command: "pwd" }),
			agentEvent({ type: "tool_execution_start", toolName: "write", path: "demo.ts" }),
		];

		expect(getActivityEvents(events, "tools")).toHaveLength(2);
		expect(getTerminalEvents(events)).toEqual([events[1]]);
	});

	it("detects artifact daemon events", () => {
		expect(isArtifactDaemonEvent(agentEvent({ type: "tool_execution_start", toolName: "artifacts" }))).toBe(true);
		expect(isArtifactDaemonEvent(agentEvent({ type: "tool_execution_start", toolName: "write" }))).toBe(false);
	});

	it("summarizes artifact daemon details", () => {
		expect(
			getArtifactDaemonDetail(
				agentEvent({
					type: "tool_execution_end",
					toolName: "artifacts",
					result: { details: { command: "create", filename: "demo.html" } },
				}),
			),
		).toBe("create demo.html");
	});
});

function promptQueued(): DaemonEvent {
	return {
		type: "prompt_queued",
		sessionId: "session-1",
		status: "streaming",
		prompt: "hello",
	};
}

function runtimeError(): DaemonEvent {
	return {
		type: "runtime_error",
		sessionId: "session-1",
		status: "error",
		message: "boom",
	};
}

function agentEvent(event: Record<string, unknown>): DaemonEvent {
	return {
		type: "agent_event",
		sessionId: "session-1",
		status: "streaming",
		event,
	};
}
