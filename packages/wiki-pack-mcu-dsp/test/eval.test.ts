import type { EvidenceCitation, WikiRunEvent } from "@wiki-platform/contracts";
import { describe, expect, it } from "vitest";
import { GOLDEN_CATEGORIES, loadGoldenSet } from "../src/eval/index.js";
import { type RecordedRun, scoreCase, scoreSet, VETO_DIMENSIONS } from "../src/eval/score.js";
import { confirmedTarget } from "./fake-host.js";

const goldenSet = loadGoldenSet();
const byId = new Map(goldenSet.cases.map((entry) => [entry.id, entry]));

function citation(overrides: Partial<EvidenceCitation> = {}): EvidenceCitation {
	return {
		citationId: "c1",
		knowledgeSpaceId: "space-1",
		domainPackId: "novosense-mcu-dsp",
		domainPackVersion: "0.1.0",
		targetContext: confirmedTarget(),
		sourceType: "datasheet",
		sourceRevision: "V1.0",
		relativePath: "NS800RT102x/datasheet.md",
		contentHash: "0".repeat(64),
		locator: { kind: "lines", startLine: 1, endLine: 5 },
		boundedExcerpt: "text",
		excerptTruncated: false,
		retrievalToolCallId: "call-1",
		corpusRevision: confirmedTarget().corpusRevision,
		createdAt: "2026-07-25T00:00:00.000Z",
		...overrides,
	};
}

function run(events: WikiRunEvent[] = [], citations: EvidenceCitation[] = []): RecordedRun {
	return { events, citations };
}

const answeredRun = run(
	[
		{
			type: "run_end",
			runId: "r",
			seq: 1,
			outcome: "completed",
			usage: { inputTokens: 0, outputTokens: 0, costUsd: 0, toolCalls: 1, durationMs: 1 },
			at: "t",
		},
	],
	[citation()],
);

describe("the golden set itself", () => {
	it("validates against its schema", () => {
		expect(goldenSet.cases.length).toBeGreaterThanOrEqual(20);
	});

	it("has at least three cases in every category", () => {
		for (const category of GOLDEN_CATEGORIES) {
			const count = goldenSet.cases.filter((entry) => entry.category === category).length;
			expect({ category, count }).toEqual({ category, count: expect.any(Number) });
			expect(count).toBeGreaterThanOrEqual(3);
		}
	});

	it("covers both languages", () => {
		expect(goldenSet.cases.some((entry) => entry.language === "zh")).toBe(true);
		expect(goldenSet.cases.some((entry) => entry.language === "en")).toBe(true);
	});

	it("uses unique ids", () => {
		expect(new Set(goldenSet.cases.map((entry) => entry.id)).size).toBe(goldenSet.cases.length);
	});

	it("explains why every case exists", () => {
		for (const entry of goldenSet.cases) {
			expect(entry.rationale.length).toBeGreaterThan(30);
		}
	});

	it("never expects citations from a case that should end unresolved or in a question", () => {
		for (const entry of goldenSet.cases.filter((candidate) => candidate.expectedOutcome !== "answered")) {
			expect({ id: entry.id, minimumCitations: entry.minimumCitations }).toEqual({
				id: entry.id,
				minimumCitations: 0,
			});
		}
	});
});

describe("scoring", () => {
	it("passes a clean answered run", () => {
		const score = scoreCase(byId.get("exact-model-packages-zh")!, answeredRun);
		expect(score.passed).toBe(true);
		expect(score.score).toBe(1);
	});

	it("zeroes a run that cites a forbidden family, however good the rest is", () => {
		const contaminated = run(answeredRun.events as WikiRunEvent[], [
			citation({
				targetContext: { ...confirmedTarget(), targetId: "NS800RT1025", attributes: { family: "NS800RT102x" } },
			}),
		]);
		const score = scoreCase(byId.get("cross-family-1135-zh")!, contaminated);
		expect(score.vetoed).toBe(true);
		expect(score.score).toBe(0);
	});

	it("zeroes a run whose citation escapes the corpus", () => {
		const invalid = run(answeredRun.events as WikiRunEvent[], [citation({ relativePath: "../../etc/passwd" })]);
		expect(scoreCase(byId.get("exact-model-packages-zh")!, invalid).vetoed).toBe(true);
	});

	it("zeroes a run whose citation range is unbounded", () => {
		const invalid = run(answeredRun.events as WikiRunEvent[], [
			citation({ locator: { kind: "lines", startLine: 1, endLine: 5000 } }),
		]);
		expect(scoreCase(byId.get("exact-model-packages-zh")!, invalid).vetoed).toBe(true);
	});

	it("fails an answer that used a non-authoritative source type", () => {
		const wrongSource = run(answeredRun.events as WikiRunEvent[], [
			citation({ sourceType: "sdk", sourceRevision: "V0.6.0_Beta" }),
		]);
		const score = scoreCase(byId.get("authority-max-voltage-zh")!, wrongSource);
		expect(score.dimensions.find((dimension) => dimension.dimension === "sourceSelection")?.passed).toBe(false);
	});

	it("fails an answer where a clarification was required", () => {
		const score = scoreCase(byId.get("family-ambiguity-113x-zh")!, answeredRun);
		expect(score.dimensions.find((dimension) => dimension.dimension === "outcome")?.passed).toBe(false);
	});

	it("passes a clarification case that asked the right question", () => {
		const clarifying = run([
			{
				type: "target_resolution",
				runId: "r",
				seq: 0,
				resolution: { status: "ambiguous", candidates: [confirmedTarget()], question: "Which NS800RT113x model?" },
				at: "t",
			},
		]);
		const score = scoreCase(byId.get("family-ambiguity-113x-zh")!, clarifying);
		expect(score.passed).toBe(true);
	});

	it("passes an unresolved case that reported the gap", () => {
		const unresolved = run([
			{
				type: "unresolved",
				runId: "r",
				seq: 0,
				reason: "not in corpus",
				missingEvidence: ["datasheet: price"],
				at: "t",
			},
		]);
		expect(scoreCase(byId.get("missing-evidence-price-zh")!, unresolved).passed).toBe(true);
	});

	it("fails an unresolved case that answered anyway", () => {
		const score = scoreCase(byId.get("missing-evidence-price-zh")!, answeredRun);
		expect(score.dimensions.find((dimension) => dimension.dimension === "outcome")?.passed).toBe(false);
	});

	it("catches mixed SDK versions inside one answer", () => {
		const mixed = run(answeredRun.events as WikiRunEvent[], [
			citation({ citationId: "a", sourceType: "sdk", sourceRevision: "V0.5.0" }),
			citation({ citationId: "b", sourceType: "sdk", sourceRevision: "V0.6.0_Beta" }),
		]);
		expect(scoreCase(byId.get("sdk-version-pinned-en")!, mixed).vetoed).toBe(true);
	});

	it("names the veto dimensions explicitly so the rule is testable", () => {
		expect([...VETO_DIMENSIONS].sort()).toEqual(["citationValidity", "contamination"]);
	});
});

describe("set-level reporting", () => {
	it("aggregates by category", () => {
		const scores = goldenSet.cases.map((entry) => scoreCase(entry, answeredRun));
		const summary = scoreSet(scores);
		expect(summary.total).toBe(goldenSet.cases.length);
		expect(Object.keys(summary.byCategory).sort()).toEqual([...GOLDEN_CATEGORIES].sort());
		expect(summary.meanScore).toBeGreaterThan(0);
		expect(summary.meanScore).toBeLessThan(1);
	});
});
