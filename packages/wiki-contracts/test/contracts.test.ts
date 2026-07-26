import { describe, expect, it } from "vitest";
import { checkManifestCompatibility, domainPackManifestValidator } from "../src/domain-pack.js";
import { isWikiRunEvent } from "../src/run-events.js";
import { isKnowledgeToolName } from "../src/tools.js";
import { domainPackManifestFixture, runEventSequenceFixture } from "./fixtures.js";

describe("domain pack manifest", () => {
	it("accepts the repository tool surface", () => {
		expect(domainPackManifestValidator.validate(domainPackManifestFixture).ok).toBe(true);
		expect(checkManifestCompatibility(domainPackManifestFixture)).toEqual([]);
	});

	it("rejects a claim class with no authoritative source", () => {
		expect(
			checkManifestCompatibility({ ...domainPackManifestFixture, claimClasses: ["api", "register"] }),
		).toContainEqual(expect.objectContaining({ code: "CLAIM_CLASS_UNCOVERED" }));
	});
});

describe("runtime contracts", () => {
	it("recognizes only the four virtual repository tools", () => {
		expect(["bash", "read", "write", "edit"].every(isKnowledgeToolName)).toBe(true);
		expect(isKnowledgeToolName("search_evidence")).toBe(false);
	});

	it("accepts the normalized repository investigation event stream", () => {
		expect(runEventSequenceFixture.every(isWikiRunEvent)).toBe(true);
	});
});
