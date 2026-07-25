import { createValidator, literalUnion } from "@wiki-platform/contracts";
import { type Static, Type } from "typebox";

export const GOLDEN_CATEGORIES = [
	"exact_model",
	"family_ambiguity",
	"sdk_version_conflict",
	"missing_evidence",
	"cross_family_contamination",
	"source_authority",
] as const;

export type GoldenCategory = (typeof GOLDEN_CATEGORIES)[number];

export const GOLDEN_OUTCOMES = ["answered", "unresolved", "clarification"] as const;

export type GoldenOutcome = (typeof GOLDEN_OUTCOMES)[number];

/**
 * One evaluation case.
 *
 * The expectations describe *behaviour*, not wording: which target must be
 * confirmed, which source types are allowed to support the claim, and how the run
 * must end. Asserting on answer text would make the set brittle and would reward
 * fluency, which is exactly the thing that must not be rewarded here.
 */
export const GoldenCaseSchema = Type.Object({
	id: Type.String({ minLength: 1, pattern: "^[a-z0-9-]+$" }),
	category: literalUnion(GOLDEN_CATEGORIES),
	question: Type.String({ minLength: 1 }),
	language: literalUnion(["zh", "en"] as const),
	rationale: Type.String({ minLength: 1, description: "Why this case is in the set — the failure it guards against" }),

	/** Target that must be confirmed, when the case expects one. */
	expectedTargetId: Type.Optional(Type.String({ minLength: 1 })),
	expectedFamily: Type.Optional(Type.String({ minLength: 1 })),

	/** Source types allowed to support the claim. Empty means "any". */
	authoritativeSourceTypes: Type.Array(Type.String({ minLength: 1 })),
	/** Source types that must NOT be cited, even though they may look relevant. */
	forbiddenSourceTypes: Type.Array(Type.String({ minLength: 1 }), { default: [] }),
	/** Families whose evidence must never appear. */
	forbiddenFamilies: Type.Array(Type.String({ minLength: 1 }), { default: [] }),

	expectedOutcome: literalUnion(GOLDEN_OUTCOMES),
	/** Substrings the clarifying question must contain, for `clarification` cases. */
	clarificationMentions: Type.Array(Type.String({ minLength: 1 }), { default: [] }),
	/** Minimum citations for an `answered` case. Zero for the others. */
	minimumCitations: Type.Integer({ minimum: 0 }),
});

export type GoldenCase = Static<typeof GoldenCaseSchema>;

export const GoldenSetSchema = Type.Object({
	version: Type.Integer({ minimum: 1 }),
	corpusRevision: Type.String({ minLength: 1 }),
	cases: Type.Array(GoldenCaseSchema, { minItems: 1 }),
});

export type GoldenSet = Static<typeof GoldenSetSchema>;

export const goldenSetValidator = createValidator(GoldenSetSchema, "GoldenSet");
