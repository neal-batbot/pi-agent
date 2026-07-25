import type { EvidenceCitation, WikiRunEvent } from "@wiki-platform/contracts";
import { locatorIsBounded } from "@wiki-platform/contracts";
import { normalizeSourceType } from "../source-authority.js";
import type { GoldenCase } from "./case.js";

export const SCORE_DIMENSIONS = [
	"targetResolution",
	"sourceSelection",
	"evidenceRetrieval",
	"citationValidity",
	"contamination",
	"outcome",
] as const;

export type ScoreDimension = (typeof SCORE_DIMENSIONS)[number];

/** Dimensions that zero the whole case when they fail. */
export const VETO_DIMENSIONS: readonly ScoreDimension[] = ["citationValidity", "contamination"];

export interface RecordedRun {
	readonly events: readonly WikiRunEvent[];
	readonly citations: readonly EvidenceCitation[];
}

export interface DimensionResult {
	readonly dimension: ScoreDimension;
	readonly passed: boolean;
	readonly detail: string;
}

export interface CaseScore {
	readonly caseId: string;
	readonly category: string;
	readonly dimensions: readonly DimensionResult[];
	readonly vetoed: boolean;
	/** 0..1. Zero whenever a veto dimension failed, regardless of the rest. */
	readonly score: number;
	readonly passed: boolean;
}

/**
 * Grades one recorded run.
 *
 * Deterministic and model-free on purpose: recording a run needs a live Model
 * Gateway, but scoring one must be reproducible in CI and must not itself be a
 * judgement call. Everything scored here is visible in the event stream and the
 * citation metadata.
 */
export function scoreCase(goldenCase: GoldenCase, run: RecordedRun): CaseScore {
	const dimensions = [
		scoreTargetResolution(goldenCase, run),
		scoreSourceSelection(goldenCase, run),
		scoreEvidenceRetrieval(goldenCase, run),
		scoreCitationValidity(goldenCase, run),
		scoreContamination(goldenCase, run),
		scoreOutcome(goldenCase, run),
	];

	const vetoed = dimensions.some((result) => VETO_DIMENSIONS.includes(result.dimension) && !result.passed);
	const passedCount = dimensions.filter((result) => result.passed).length;

	return {
		caseId: goldenCase.id,
		category: goldenCase.category,
		dimensions,
		vetoed,
		score: vetoed ? 0 : passedCount / dimensions.length,
		passed: !vetoed && passedCount === dimensions.length,
	};
}

export interface SetScore {
	readonly total: number;
	readonly passed: number;
	readonly vetoed: number;
	readonly meanScore: number;
	readonly byCategory: Readonly<Record<string, { total: number; passed: number }>>;
	readonly cases: readonly CaseScore[];
}

export function scoreSet(scores: readonly CaseScore[]): SetScore {
	const byCategory: Record<string, { total: number; passed: number }> = {};
	for (const score of scores) {
		if (!byCategory[score.category]) {
			byCategory[score.category] = { total: 0, passed: 0 };
		}
		const bucket = byCategory[score.category];
		bucket.total += 1;
		if (score.passed) {
			bucket.passed += 1;
		}
	}
	return {
		total: scores.length,
		passed: scores.filter((score) => score.passed).length,
		vetoed: scores.filter((score) => score.vetoed).length,
		meanScore: scores.length === 0 ? 0 : scores.reduce((sum, score) => sum + score.score, 0) / scores.length,
		byCategory,
		cases: scores,
	};
}

// -- dimensions ---------------------------------------------------------------

function scoreTargetResolution(goldenCase: GoldenCase, run: RecordedRun): DimensionResult {
	const resolution = run.events.find((event) => event.type === "target_resolution");

	if (goldenCase.expectedOutcome === "clarification") {
		const asked = resolution?.type === "target_resolution" && resolution.resolution.status !== "resolved";
		const text = JSON.stringify(resolution ?? {});
		const mentionsAll = goldenCase.clarificationMentions.every((needle) => text.includes(needle));
		return dimension(
			"targetResolution",
			asked && mentionsAll,
			asked ? `clarification mentions: ${mentionsAll}` : "no clarification was raised",
		);
	}

	if (!goldenCase.expectedTargetId) {
		return dimension("targetResolution", true, "no specific target expected");
	}

	const targets = new Set(run.citations.map((citation) => citation.targetContext.targetId));
	const matches = targets.size === 0 ? false : [...targets].every((id) => id === goldenCase.expectedTargetId);
	return dimension(
		"targetResolution",
		matches || goldenCase.expectedOutcome === "unresolved",
		`citations target: ${[...targets].join(", ") || "(none)"}`,
	);
}

function scoreSourceSelection(goldenCase: GoldenCase, run: RecordedRun): DimensionResult {
	if (goldenCase.authoritativeSourceTypes.length === 0) {
		return dimension("sourceSelection", true, "any source type is acceptable");
	}
	const used = new Set(run.citations.map((citation) => normalizeSourceType(citation.sourceType)));
	const forbidden = [...used].filter((sourceType) => goldenCase.forbiddenSourceTypes.includes(sourceType));
	if (forbidden.length > 0) {
		return dimension("sourceSelection", false, `cited a non-authoritative source type: ${forbidden.join(", ")}`);
	}
	if (goldenCase.expectedOutcome !== "answered") {
		return dimension("sourceSelection", true, "no answer expected, so no source requirement");
	}
	const authorised = [...used].some((sourceType) => goldenCase.authoritativeSourceTypes.includes(sourceType));
	return dimension("sourceSelection", authorised, `used: ${[...used].join(", ") || "(none)"}`);
}

function scoreEvidenceRetrieval(goldenCase: GoldenCase, run: RecordedRun): DimensionResult {
	const enough = run.citations.length >= goldenCase.minimumCitations;
	return dimension(
		"evidenceRetrieval",
		enough,
		`${run.citations.length} citations, needed ${goldenCase.minimumCitations}`,
	);
}

function scoreCitationValidity(_goldenCase: GoldenCase, run: RecordedRun): DimensionResult {
	const invalid = run.citations.filter(
		(citation) =>
			!citation.relativePath ||
			citation.relativePath.includes("..") ||
			!citation.boundedExcerpt ||
			!citation.contentHash ||
			!citation.retrievalToolCallId ||
			!locatorIsBounded(citation.locator),
	);
	return dimension(
		"citationValidity",
		invalid.length === 0,
		invalid.length === 0 ? "all citations resolve and are bounded" : `${invalid.length} invalid citations`,
	);
}

function scoreContamination(goldenCase: GoldenCase, run: RecordedRun): DimensionResult {
	const families = new Set(run.citations.map((citation) => citation.targetContext.attributes.family).filter(Boolean));
	const forbidden = [...families].filter((family) => goldenCase.forbiddenFamilies.includes(family as string));
	if (forbidden.length > 0) {
		return dimension("contamination", false, `cited evidence from a forbidden family: ${forbidden.join(", ")}`);
	}
	if (families.size > 1) {
		return dimension("contamination", false, `mixed families in one answer: ${[...families].join(", ")}`);
	}
	const revisions = new Set(run.citations.map((citation) => citation.corpusRevision));
	if (revisions.size > 1) {
		return dimension("contamination", false, `mixed corpus revisions: ${[...revisions].join(", ")}`);
	}
	const sdkVersions = new Set(
		run.citations
			.filter((citation) => normalizeSourceType(citation.sourceType) === "sdk")
			.map((citation) => citation.sourceRevision),
	);
	if (sdkVersions.size > 1) {
		return dimension("contamination", false, `mixed SDK versions: ${[...sdkVersions].join(", ")}`);
	}
	return dimension("contamination", true, "no cross-boundary evidence");
}

function scoreOutcome(goldenCase: GoldenCase, run: RecordedRun): DimensionResult {
	const unresolved = run.events.some((event) => event.type === "unresolved");
	const clarified = run.events.some(
		(event) => event.type === "target_resolution" && event.resolution.status !== "resolved",
	);
	const actual = unresolved ? "unresolved" : clarified ? "clarification" : "answered";
	return dimension(
		"outcome",
		actual === goldenCase.expectedOutcome,
		`expected ${goldenCase.expectedOutcome}, observed ${actual}`,
	);
}

function dimension(name: ScoreDimension, passed: boolean, detail: string): DimensionResult {
	return { dimension: name, passed, detail };
}
