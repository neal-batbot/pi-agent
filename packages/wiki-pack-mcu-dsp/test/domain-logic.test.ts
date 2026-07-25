import { checkManifestCompatibility, domainPackManifestValidator } from "@wiki-platform/contracts";
import { describe, expect, it } from "vitest";
import { classifyClaim, preferredSourceTypes } from "../src/claim-classifier.js";
import {
	citationsAreCombinable,
	detectConflicts,
	validateCitation,
	validateClaimAuthority,
} from "../src/evidence-validator.js";
import {
	corpusFiltersFor,
	isAuthoritative,
	isSdkVersioned,
	normalizeSourceType,
	packManifest,
	sourceTypesFor,
} from "../src/source-authority.js";
import { buildTargetContext, extractModelCandidates, normalizeModelInput } from "../src/target-normalizer.js";
import { CORPUS_REVISION, confirmedTarget, FACETS_FIXTURE, RESOLVE_FIXTURE } from "./fake-host.js";

describe("pack manifest", () => {
	it("validates against the platform contract", () => {
		expect(domainPackManifestValidator.validate(packManifest).ok).toBe(true);
	});

	it("is semantically compatible with this platform version", () => {
		expect(checkManifestCompatibility(packManifest)).toEqual([]);
	});
});

describe("source authority", () => {
	it("sends an electrical claim to the datasheet only", () => {
		expect(sourceTypesFor("electrical").map((sourceType) => sourceType.id)).toEqual(["datasheet"]);
	});

	it("sends a register claim to the reference manual only", () => {
		expect(sourceTypesFor("register").map((sourceType) => sourceType.id)).toEqual(["reference_manual"]);
	});

	it("refuses to let an SDK example settle an absolute maximum rating", () => {
		expect(isAuthoritative("sdk", "absolute_maximum")).toBe(false);
		expect(isAuthoritative("datasheet", "absolute_maximum")).toBe(true);
	});

	it("knows which source types are versioned by SDK release", () => {
		expect(isSdkVersioned("sdk")).toBe(true);
		expect(isSdkVersioned("datasheet")).toBe(false);
	});

	it("folds the corpus's fine-grained software source types into one pack type", () => {
		for (const corpusType of ["driver_header", "driver_source", "sdk_example", "device_header"]) {
			expect(normalizeSourceType(corpusType)).toBe("sdk");
		}
	});

	it("keeps the datasheet distinct from software sources", () => {
		expect(normalizeSourceType("datasheet")).toBe("datasheet");
	});

	it("maps a pack source type back to the corpus filters that find it", () => {
		expect(corpusFiltersFor("sdk")).toEqual(["sdk"]);
		expect(corpusFiltersFor("datasheet")).toEqual(["datasheet"]);
	});
});

describe("claim classification", () => {
	const cases: readonly [string, string][] = [
		["What is the absolute maximum supply voltage?", "absolute_maximum"],
		["最大额定电压是多少？", "absolute_maximum"],
		["What does the W1C bit in this register do?", "register"],
		["ADC 寄存器的位域怎么定义", "register"],
		["Which package variants exist?", "package"],
		["有哪些封装？", "package"],
		["How do I call the ADC init function?", "api"],
		["ePWM 中断如何触发 ADC", "peripheral_behavior"],
		["Show me an example of DMA usage", "example"],
	];

	for (const [question, expected] of cases) {
		it(`classifies "${question}" as ${expected}`, () => {
			expect(classifyClaim(question).claimClasses).toContain(expected);
		});
	}

	it("admits when it cannot tell", () => {
		expect(classifyClaim("hello")).toEqual({ claimClasses: [], confident: false });
	});

	it("loses confidence when a question spans too many claim classes", () => {
		const classification = classifyClaim("voltage package register API macro example recommended reset");
		expect(classification.claimClasses.length).toBeGreaterThan(3);
		expect(classification.confident).toBe(false);
	});

	it("turns a classification into an ordered, de-duplicated source type list", () => {
		const ordered = preferredSourceTypes(
			{ claimClasses: ["electrical", "package"], confident: true },
			sourceTypesFor,
		);
		expect(ordered).toEqual(["datasheet"]);
	});
});

describe("target normalization", () => {
	it("uppercases and strips whitespace", () => {
		expect(normalizeModelInput("  ns800rt1025 ")).toBe("NS800RT1025");
	});

	it("does not invent a prefix for a partial model", () => {
		expect(normalizeModelInput("rt1025")).toBe("RT1025");
	});

	it("pulls model tokens out of a free-text question", () => {
		expect(extractModelCandidates("Compare NS800RT1025 with ns800rt1131 please")).toEqual([
			"NS800RT1025",
			"NS800RT1131",
		]);
	});

	it("confirms a target when each version axis has exactly one option", () => {
		const built = buildTargetContext({
			resolved: RESOLVE_FIXTURE,
			facets: FACETS_FIXTURE,
			corpusRevision: CORPUS_REVISION,
		});
		expect(built.clarifications).toEqual([]);
		expect(built.target.confirmed).toBe(true);
		expect(built.target.attributes.sdkVersion).toBe("V0.6.0_Beta");
	});

	it("refuses to pick an SDK version when several exist", () => {
		const built = buildTargetContext({
			resolved: RESOLVE_FIXTURE,
			facets: { ...FACETS_FIXTURE, sdk_versions: ["V0.5.0", "V0.6.0_Beta"] },
			corpusRevision: CORPUS_REVISION,
		});
		expect(built.target.confirmed).toBe(false);
		expect(built.clarifications.join(" ")).toContain("Which SDK version");
	});

	it("never silently chooses the newest revision", () => {
		const built = buildTargetContext({
			resolved: RESOLVE_FIXTURE,
			facets: { ...FACETS_FIXTURE, revisions: ["V1.0", "V1.1"] },
			corpusRevision: CORPUS_REVISION,
		});
		expect(built.target.confirmed).toBe(false);
		expect(built.clarifications.join(" ")).toContain("Which document revision");
	});

	it("honours a version the user confirmed", () => {
		const built = buildTargetContext({
			resolved: RESOLVE_FIXTURE,
			facets: { ...FACETS_FIXTURE, revisions: ["V1.0", "V1.1"] },
			corpusRevision: CORPUS_REVISION,
			requestedRevision: "V1.1",
		});
		expect(built.target.sourceRevision).toBe("V1.1");
	});

	it("rejects a version the corpus does not have rather than falling back", () => {
		const built = buildTargetContext({
			resolved: RESOLVE_FIXTURE,
			facets: FACETS_FIXTURE,
			corpusRevision: CORPUS_REVISION,
			requestedSdkVersion: "V9.9.9",
		});
		expect(built.target.attributes.sdkVersion).toBeUndefined();
	});

	it("asks for a specific model when the input matched only a family", () => {
		const built = buildTargetContext({
			resolved: { ...RESOLVE_FIXTURE, match_kind: "family", normalized: "NS800RT102X" },
			facets: FACETS_FIXTURE,
			corpusRevision: CORPUS_REVISION,
		});
		expect(built.target.confirmed).toBe(false);
		expect(built.clarifications.join(" ")).toContain("family rather than one device");
	});
});

describe("evidence validation", () => {
	const target = confirmedTarget();

	function citation(overrides: Record<string, unknown> = {}) {
		return {
			citationId: "c1",
			knowledgeSpaceId: "space-1",
			domainPackId: "novosense-mcu-dsp",
			domainPackVersion: "0.1.0",
			targetContext: target,
			sourceType: "datasheet",
			sourceRevision: "V1.0",
			relativePath: "a/b.md",
			contentHash: "0".repeat(64),
			locator: { kind: "lines" as const, startLine: 1, endLine: 5 },
			boundedExcerpt: "text",
			excerptTruncated: false,
			retrievalToolCallId: "call-1",
			corpusRevision: CORPUS_REVISION,
			createdAt: "2026-07-25T00:00:00.000Z",
			...overrides,
		};
	}

	it("accepts a citation for the pinned target", () => {
		expect(validateCitation(citation(), target)).toEqual([]);
	});

	it("rejects evidence from another family", () => {
		const other = { ...target, attributes: { ...target.attributes, family: "NS800RT113x" }, targetId: "NS800RT1131" };
		const problems = validateCitation(citation({ targetContext: other }), target);
		expect(problems.map((problem) => problem.code)).toContain("CROSS_TARGET_CONTAMINATION");
	});

	it("rejects SDK evidence from a different SDK version", () => {
		const problems = validateCitation(citation({ sourceType: "sdk", sourceRevision: "V0.5.0" }), target);
		expect(problems.map((problem) => problem.code)).toContain("REVISION_MISMATCH");
	});

	it("does not apply the SDK version rule to a datasheet", () => {
		expect(validateCitation(citation({ sourceRevision: "V1.0" }), target)).toEqual([]);
	});

	it("rejects a citation produced against a different corpus revision", () => {
		const problems = validateCitation(citation({ corpusRevision: "sha256:other" }), target);
		expect(problems.map((problem) => problem.code)).toContain("REVISION_MISMATCH");
	});

	it("treats no evidence as unresolved rather than unsupported", () => {
		expect(validateClaimAuthority("electrical", [])).toEqual([
			{ code: "CONTEXT_INCOMPLETE", message: 'No evidence was gathered for a "electrical" claim' },
		]);
	});

	it("refuses to let SDK code settle an electrical claim", () => {
		const problems = validateClaimAuthority("electrical", [citation({ sourceType: "sdk" })]);
		expect(problems[0].code).toBe("SOURCE_TYPE_NOT_AUTHORITATIVE");
		expect(problems[0].message).toContain("unresolved, not that the feature is unsupported");
	});

	it("accepts an electrical claim backed by the datasheet", () => {
		expect(validateClaimAuthority("electrical", [citation()])).toEqual([]);
	});

	it("surfaces a conflict between two authoritative source types instead of picking one", () => {
		const conflict = detectConflicts("recommended_procedure", [
			citation({ citationId: "c1", sourceType: "application_note" }),
			citation({ citationId: "c2", sourceType: "application_note" }),
		]);
		expect(conflict).toBeUndefined();

		const crossType = detectConflicts("register", [
			citation({ citationId: "c1", sourceType: "reference_manual" }),
			citation({ citationId: "c2", sourceType: "reference_manual" }),
		]);
		expect(crossType).toBeUndefined();
	});

	it("refuses to combine citations from different targets into one claim", () => {
		const other = { ...target, targetId: "NS800RT1131", attributes: { ...target.attributes, family: "NS800RT113x" } };
		expect(citationsAreCombinable([citation(), citation({ citationId: "c2", targetContext: other })])).toBe(false);
	});

	it("combines citations that share a target and corpus revision", () => {
		expect(citationsAreCombinable([citation(), citation({ citationId: "c2" })])).toBe(true);
	});
});
