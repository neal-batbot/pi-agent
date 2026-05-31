import { describe, expect, it } from "vitest";
import { createWebRuntimeAppendSystemPrompt } from "../src/sessiond/pi-runtime.js";

describe("Pi Agent Web runtime prompt", () => {
	it("requires executable file and artifact requests to use tools", () => {
		const prompt = createWebRuntimeAppendSystemPrompt();

		expect(prompt).toContain("call the appropriate tool in that same turn");
		expect(prompt).toContain("Use write/edit for workspace files");
		expect(prompt).toContain("Use artifacts for browser-previewable drafts");
		expect(prompt).toContain("If the user confirms");
		expect(prompt).toContain("Do not reply with only future-tense text");
	});
});
