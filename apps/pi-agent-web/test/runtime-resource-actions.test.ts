import { describe, expect, it } from "vitest";
import {
	canInvokeRuntimeResource,
	createRuntimeResourcePrompt,
	createRuntimeResourceWorkbenchEvent,
	runtimeResourceActionLabel,
} from "../src/client/runtime-resource-actions.js";
import type { RuntimeResourceSummary } from "../src/shared/types.js";

describe("runtime resource actions", () => {
	it("creates prompts for skills, prompts, and commands", () => {
		expect(createRuntimeResourcePrompt("skill", createResource("skills/review/SKILL.md"))).toBe(
			"Use the Pi skill resource SKILL.md from skills/review/SKILL.md for the next response.",
		);
		expect(createRuntimeResourcePrompt("prompt", createResource("prompts/release.md"))).toBe(
			"Use the Pi prompt resource release.md from prompts/release.md for the next response.",
		);
		expect(createRuntimeResourcePrompt("command", createResource("commands/audit.md"))).toBe(
			"Run the Pi command resource audit.md from commands/audit.md.",
		);
	});

	it("creates Workbench audit events for runtime resource actions", () => {
		expect(
			createRuntimeResourceWorkbenchEvent({
				id: "event-1",
				kind: "skill",
				resource: createResource("skills/review/SKILL.md"),
				createdAt: "2026-05-31T00:00:00.000Z",
				workspaceId: "workspace-1",
				sessionId: "session-1",
			}),
		).toEqual({
			id: "event-1",
			type: "plugin",
			title: "Use skill SKILL.md",
			detail: "runtime-resource:skill:skills/review/SKILL.md",
			createdAt: "2026-05-31T00:00:00.000Z",
			workspaceId: "workspace-1",
			sessionId: "session-1",
		});
	});

	it("allows only enabled runtime resources to be invoked", () => {
		expect(canInvokeRuntimeResource("skill", createResource("skills/review/SKILL.md"))).toBe(true);
		expect(canInvokeRuntimeResource("command", createResource("commands/audit.md"))).toBe(true);
		expect(canInvokeRuntimeResource("extension", createResource("extensions/demo.ts"))).toBe(false);
		expect(canInvokeRuntimeResource("theme", createResource("themes/demo.json"))).toBe(false);
		expect(canInvokeRuntimeResource("skill", createResource("skills/review/SKILL.md", false))).toBe(false);
	});

	it("labels runtime-only and disabled resources without exposing them as prompt actions", () => {
		expect(runtimeResourceActionLabel("skill", createResource("skills/review/SKILL.md"))).toBe("Use");
		expect(runtimeResourceActionLabel("extension", createResource("extensions/demo.ts"))).toBe("Runtime only");
		expect(runtimeResourceActionLabel("theme", createResource("themes/demo.json"))).toBe("Runtime only");
		expect(runtimeResourceActionLabel("skill", createResource("skills/review/SKILL.md", false))).toBe("Disabled");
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
