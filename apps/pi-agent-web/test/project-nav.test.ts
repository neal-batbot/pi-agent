import { describe, expect, it } from "vitest";
import { sessionArchiveAction } from "../src/client/components/project-nav.js";

describe("project navigation session actions", () => {
	it("maps active sessions to archive and archived sessions to restore", () => {
		expect(sessionArchiveAction({ archived: false })).toBe("archive");
		expect(sessionArchiveAction({ archived: true })).toBe("restore");
	});
});
