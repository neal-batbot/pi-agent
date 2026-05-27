import { describe, expect, it } from "vitest";
import { createScopedSessionPaths } from "../src/client/remote-session.js";

describe("remote session paths", () => {
	it("builds workspace-scoped session paths without leaking raw workspace paths", () => {
		const paths = createScopedSessionPaths("project-1:workspace-0123456789abcdef", "session-1");

		expect(paths.history).toBe("/api/workspaces/project-1%3Aworkspace-0123456789abcdef/sessions/session-1/history");
		expect(paths.prompt).toBe("/api/workspaces/project-1%3Aworkspace-0123456789abcdef/sessions/session-1/prompt");
		expect(paths.events).toBe("/api/workspaces/project-1%3Aworkspace-0123456789abcdef/sessions/session-1/events");
		expect(JSON.stringify(paths)).not.toContain("/Users/");
	});
});
