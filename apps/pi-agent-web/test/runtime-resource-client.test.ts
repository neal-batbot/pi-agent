import { describe, expect, it } from "vitest";
import { runRuntimeResourceActionRequest } from "../src/client/runtime-resource-client.js";
import type { RuntimeResourceSummary } from "../src/shared/types.js";

describe("runtime resource client action", () => {
	it("blocks invocation when no session is selected", async () => {
		await expect(
			runRuntimeResourceActionRequest({
				createdAt: "2026-05-31T00:00:00.000Z",
				kind: "skill",
				resource: createResource("skills/review/SKILL.md"),
				sessionId: "",
				workspaceId: "workspace-1",
			}),
		).resolves.toEqual({
			status: "blocked",
			message: "Select a session before using a runtime resource.",
		});
	});

	it("blocks runtime-only and disabled resources before posting prompts", async () => {
		const calls: string[] = [];

		await expect(
			runRuntimeResourceActionRequest({
				createdAt: "2026-05-31T00:00:00.000Z",
				kind: "extension",
				resource: createResource("extensions/demo.ts"),
				sessionId: "session-1",
				workspaceId: "workspace-1",
				post: async (path) => {
					calls.push(path);
				},
			}),
		).resolves.toEqual({
			status: "blocked",
			message: "Runtime resource demo.ts is not prompt-invokable.",
		});

		await expect(
			runRuntimeResourceActionRequest({
				createdAt: "2026-05-31T00:00:00.000Z",
				kind: "skill",
				resource: createResource("skills/review/SKILL.md", false),
				sessionId: "session-1",
				workspaceId: "workspace-1",
				post: async (path) => {
					calls.push(path);
				},
			}),
		).resolves.toEqual({
			status: "blocked",
			message: "Runtime resource SKILL.md is disabled.",
		});
		expect(calls).toEqual([]);
	});

	it("posts a scoped prompt request and returns a Workbench audit event", async () => {
		const calls: Array<{ path: string; init?: RequestInit }> = [];

		await expect(
			runRuntimeResourceActionRequest({
				createdAt: "2026-05-31T00:00:01.000Z",
				kind: "command",
				resource: createResource("commands/audit.md"),
				sessionId: "session-1",
				workspaceId: "workspace/one",
				post: async (path, init) => {
					calls.push({ path, init });
				},
			}),
		).resolves.toEqual({
			status: "completed",
			event: {
				id: `runtime-resource-command-${Date.parse("2026-05-31T00:00:01.000Z")}`,
				type: "plugin",
				title: "Use command audit.md",
				detail: "runtime-resource:command:commands/audit.md",
				createdAt: "2026-05-31T00:00:01.000Z",
				workspaceId: "workspace/one",
				sessionId: "session-1",
			},
		});

		expect(calls).toEqual([
			{
				path: "/api/workspaces/workspace%2Fone/sessions/session-1/prompt",
				init: {
					method: "POST",
					body: JSON.stringify({ prompt: "Run the Pi command resource audit.md from commands/audit.md." }),
				},
			},
		]);
	});

	it("normalizes prompt POST failures for UI audit handling", async () => {
		await expect(
			runRuntimeResourceActionRequest({
				createdAt: "2026-05-31T00:00:00.000Z",
				kind: "prompt",
				resource: createResource("prompts/release.md"),
				sessionId: "session-1",
				workspaceId: "workspace-1",
				post: async () => {
					throw new Error("prompt unavailable");
				},
			}),
		).resolves.toEqual({
			status: "failed",
			auditTitle: "Runtime resource action failed",
			message: "prompt unavailable",
		});
	});
});

function createResource(path: string, enabled = true): RuntimeResourceSummary {
	return {
		path,
		enabled,
		source: "npm:pi-demo",
		scope: "project",
		origin: "package",
	};
}
