import { describe, expect, it } from "vitest";
import { getAgentPayload } from "../src/client/workbench-event-view.js";
import { createDaemonWorkbenchEvent, createRuntimeInterruptedWorkbenchEvent } from "../src/server/workbench-events.js";
import type { DaemonEvent } from "../src/shared/types.js";

describe("workbench events", () => {
	it("classifies prompt and runtime errors", () => {
		expect(
			createDaemonWorkbenchEvent(
				{ type: "prompt_queued", sessionId: "session-1", prompt: "run checks", status: "streaming" },
				"workspace-1",
			),
		).toMatchObject({
			type: "message",
			title: "prompt_queued",
			detail: "run checks",
		});
		expect(
			createDaemonWorkbenchEvent(
				{ type: "runtime_error", sessionId: "session-1", message: "provider failed", status: "error" },
				"workspace-1",
			),
		).toMatchObject({
			type: "error",
			title: "runtime_error",
			detail: "provider failed",
		});
	});

	it("creates audit events for interrupted runtimes after server restart", () => {
		expect(
			createRuntimeInterruptedWorkbenchEvent({
				sessionId: "session-1",
				workspaceId: "workspace-1",
				message: "Session runtime was interrupted by server restart",
			}),
		).toMatchObject({
			type: "error",
			title: "runtime interrupted",
			detail: "Session runtime was interrupted by server restart",
			workspaceId: "workspace-1",
			sessionId: "session-1",
		});
	});

	it("classifies file and terminal tool events from nested arguments", () => {
		expect(
			createDaemonWorkbenchEvent(
				createAgentEvent({
					type: "tool_execution_start",
					toolName: "write",
					args: { path: "src/app.ts" },
				}),
				"workspace-1",
			),
		).toMatchObject({
			type: "file",
			title: "tool_execution_start",
			detail: "src/app.ts",
		});
		expect(
			createDaemonWorkbenchEvent(
				createAgentEvent({
					type: "tool_execution_start",
					toolName: "bash",
					arguments: { command: "npm run check" },
				}),
				"workspace-1",
			),
		).toMatchObject({
			type: "terminal",
			title: "tool_execution_start",
			detail: "npm run check",
		});
	});

	it("classifies generic tool events separately from messages", () => {
		expect(
			createDaemonWorkbenchEvent(
				createAgentEvent({
					type: "tool_execution_start",
					toolName: "read",
					args: { path: "README.md" },
				}),
				"workspace-1",
			),
		).toMatchObject({
			type: "tool",
			title: "tool_execution_start",
			detail: "README.md",
		});
	});

	it("classifies artifact tool events as artifact activity", () => {
		const event: DaemonEvent = {
			type: "agent_event",
			sessionId: "session-1",
			status: "streaming",
			event: {
				type: "tool_execution_end",
				toolName: "artifacts",
				result: {
					details: {
						command: "create",
						filename: "demo.html",
					},
				},
			},
		};

		expect(createDaemonWorkbenchEvent(event, "workspace-1")).toMatchObject({
			type: "artifact",
			title: "tool_execution_end",
			detail: "create demo.html",
			workspaceId: "workspace-1",
			sessionId: "session-1",
		});
	});

	it("keeps artifact arguments available for live workbench rendering", () => {
		const event: DaemonEvent = {
			type: "agent_event",
			sessionId: "session-1",
			status: "streaming",
			event: {
				type: "tool_execution_end",
				toolName: "artifacts",
				args: {
					command: "create",
					filename: "demo.html",
				},
				result: {
					details: {
						command: "create",
						filename: "demo.html",
					},
				},
			},
		};

		expect(getAgentPayload(event)).toMatchObject({
			type: "tool_execution_end",
			toolName: "artifacts",
			args: { command: "create", filename: "demo.html" },
			result: { details: { command: "create", filename: "demo.html" } },
		});
	});
});

function createAgentEvent(event: unknown): DaemonEvent {
	return {
		type: "agent_event",
		sessionId: "session-1",
		status: "streaming",
		event,
	};
}
