import { describe, expect, it } from "vitest";
import { resourceDisplayName } from "../src/client/resource-display.js";

describe("resourceDisplayName", () => {
	it("returns the last path segment for POSIX and Windows paths", () => {
		expect(resourceDisplayName("/workspace/.pi/skills/demo/SKILL.md")).toBe("SKILL.md");
		expect(resourceDisplayName("C:\\workspace\\.pi\\extensions\\demo.ts")).toBe("demo.ts");
	});

	it("falls back to the original value when no segment exists", () => {
		expect(resourceDisplayName("")).toBe("");
	});
});
