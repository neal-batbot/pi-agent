import { describe, expect, it } from "vitest";
import { checkManifestCompatibility, domainPackManifestValidator } from "../src/domain-pack.js";
import { evidenceCitationValidator, locatorIsBounded, MAX_EVIDENCE_LINES } from "../src/evidence.js";
import { maintenanceDedupeKey, maintenanceSignalValidator } from "../src/maintenance.js";
import { proposalIsPublishable, uncoveredReviewScopes, wikiProposalValidator } from "../src/proposal.js";
import { isWikiRunEvent } from "../src/run-events.js";
import { targetContextValidator, targetsAreDisjoint } from "../src/target-context.js";
import { toolResponseEnvelopeValidator } from "../src/tools.js";
import {
	domainPackManifestFixture,
	evidenceCitationFixture,
	maintenanceSignalFixture,
	runEventSequenceFixture,
	targetContextFixture,
	toolResponseEnvelopeFixture,
	wikiProposalFixture,
} from "./fixtures.js";

describe("frozen contract fixtures", () => {
	it("every fixture validates against its schema", () => {
		expect(targetContextValidator.validate(targetContextFixture).ok).toBe(true);
		expect(evidenceCitationValidator.validate(evidenceCitationFixture).ok).toBe(true);
		expect(toolResponseEnvelopeValidator.validate(toolResponseEnvelopeFixture).ok).toBe(true);
		expect(domainPackManifestValidator.validate(domainPackManifestFixture).ok).toBe(true);
		expect(maintenanceSignalValidator.validate(maintenanceSignalFixture).ok).toBe(true);
		expect(wikiProposalValidator.validate(wikiProposalFixture).ok).toBe(true);
	});

	it("survives a JSON round trip unchanged", () => {
		for (const fixture of [
			targetContextFixture,
			evidenceCitationFixture,
			domainPackManifestFixture,
			maintenanceSignalFixture,
			wikiProposalFixture,
		]) {
			expect(JSON.parse(JSON.stringify(fixture))).toEqual(fixture);
		}
	});

	it("rejects a citation whose excerpt is missing", () => {
		const { boundedExcerpt: _dropped, ...withoutExcerpt } = evidenceCitationFixture;
		const result = evidenceCitationValidator.validate(withoutExcerpt);
		expect(result.ok).toBe(false);
	});

	it("rejects a citation whose path escapes the corpus", () => {
		const result = evidenceCitationValidator.validate({ ...evidenceCitationFixture, relativePath: "" });
		expect(result.ok).toBe(false);
	});
});

describe("evidence locators", () => {
	it("accepts a bounded line range", () => {
		expect(locatorIsBounded({ kind: "lines", startLine: 10, endLine: 10 + MAX_EVIDENCE_LINES - 1 })).toBe(true);
	});

	it("rejects a range one line too wide", () => {
		expect(locatorIsBounded({ kind: "lines", startLine: 10, endLine: 10 + MAX_EVIDENCE_LINES })).toBe(false);
	});

	it("rejects an inverted range", () => {
		expect(locatorIsBounded({ kind: "lines", startLine: 30, endLine: 10 })).toBe(false);
	});
});

describe("target isolation", () => {
	it("treats different source revisions as disjoint", () => {
		expect(targetsAreDisjoint(targetContextFixture, { ...targetContextFixture, sourceRevision: "250101" })).toBe(
			true,
		);
	});

	it("treats an identical target as joinable", () => {
		expect(targetsAreDisjoint(targetContextFixture, { ...targetContextFixture })).toBe(false);
	});
});

describe("domain pack compatibility", () => {
	it("accepts the reference manifest", () => {
		expect(checkManifestCompatibility(domainPackManifestFixture)).toEqual([]);
	});

	it("flags a claim class no source type covers", () => {
		const problems = checkManifestCompatibility({
			...domainPackManifestFixture,
			claimClasses: [...domainPackManifestFixture.claimClasses, "thermal"],
		});
		expect(problems.map((problem) => problem.code)).toContain("CLAIM_CLASS_UNCOVERED");
	});

	it("flags a manifest with no isolating attribute", () => {
		const problems = checkManifestCompatibility({
			...domainPackManifestFixture,
			targetAttributes: domainPackManifestFixture.targetAttributes.map((attribute) => ({
				...attribute,
				isolating: false,
			})),
		});
		expect(problems.map((problem) => problem.code)).toContain("ISOLATING_ATTRIBUTE_MISSING");
	});

	it("flags a platform contract version mismatch", () => {
		const problems = checkManifestCompatibility({ ...domainPackManifestFixture, platformContractVersion: "2.0.0" });
		expect(problems.map((problem) => problem.code)).toContain("PLATFORM_VERSION_MISMATCH");
	});
});

describe("maintenance signals", () => {
	it("produces a stable dedupe key regardless of topic casing and padding", () => {
		const left = maintenanceDedupeKey({
			knowledgeSpaceId: "s",
			domainPackId: "p",
			kind: "missing_knowledge",
			targetId: "t",
			topic: " ADC-Trigger ",
		});
		const right = maintenanceDedupeKey({
			knowledgeSpaceId: "s",
			domainPackId: "p",
			kind: "missing_knowledge",
			targetId: "t",
			topic: "adc-trigger",
		});
		expect(left).toBe(right);
	});

	it("distinguishes signals about different targets", () => {
		const left = maintenanceDedupeKey({
			knowledgeSpaceId: "s",
			domainPackId: "p",
			kind: "missing_knowledge",
			targetId: "a",
			topic: "x",
		});
		const right = maintenanceDedupeKey({
			knowledgeSpaceId: "s",
			domainPackId: "p",
			kind: "missing_knowledge",
			targetId: "b",
			topic: "x",
		});
		expect(left).not.toBe(right);
	});
});

describe("proposal review coverage", () => {
	const pageChange = wikiProposalFixture.pageChanges[0];

	it("reports every required scope as uncovered when nobody has reviewed", () => {
		expect(uncoveredReviewScopes(pageChange, [])).toEqual(["peripheral-adc", "family-ns800rt"]);
	});

	it("keeps a cross-scope change unpublishable until all scopes accept", () => {
		const partial = [
			{
				decisionId: "d1",
				proposalId: wikiProposalFixture.proposalId,
				pageChangeId: pageChange.pageChangeId,
				reviewerId: "r1",
				reviewScopeId: "peripheral-adc",
				decision: "accept" as const,
				decidedAt: "2026-07-25T06:00:00.000Z",
			},
		];
		expect(uncoveredReviewScopes(pageChange, partial)).toEqual(["family-ns800rt"]);
		expect(proposalIsPublishable(wikiProposalFixture, partial)).toBe(false);
	});

	it("publishes once every scope accepts", () => {
		const full = ["peripheral-adc", "family-ns800rt"].map((reviewScopeId, index) => ({
			decisionId: `d${index}`,
			proposalId: wikiProposalFixture.proposalId,
			pageChangeId: pageChange.pageChangeId,
			reviewerId: "r1",
			reviewScopeId,
			decision: "accept" as const,
			decidedAt: "2026-07-25T06:00:00.000Z",
		}));
		expect(proposalIsPublishable(wikiProposalFixture, full)).toBe(true);
	});

	it("never publishes a proposal with a lint error", () => {
		const linted = {
			...wikiProposalFixture,
			lint: [
				{
					rule: "citation_resolves" as const,
					severity: "error" as const,
					message: "citation 1 no longer resolves",
				},
			],
		};
		expect(proposalIsPublishable(linted, [])).toBe(false);
	});
});

describe("run events", () => {
	it("accepts the reference sequence and keeps seq monotonic", () => {
		expect(runEventSequenceFixture.every(isWikiRunEvent)).toBe(true);
		const seqs = runEventSequenceFixture.map((event) => event.seq);
		expect(seqs).toEqual([...seqs].sort((left, right) => left - right));
		expect(new Set(seqs).size).toBe(seqs.length);
	});

	it("rejects an event with an unknown type", () => {
		expect(isWikiRunEvent({ type: "thinking_delta", runId: "r", seq: 0, at: "now" })).toBe(false);
	});

	it("rejects an event without a sequence number", () => {
		expect(isWikiRunEvent({ type: "run_start", runId: "r", at: "now" })).toBe(false);
	});
});
