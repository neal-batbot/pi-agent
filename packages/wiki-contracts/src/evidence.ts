import { type Static, Type } from "typebox";
import { createValidator } from "./platform.js";
import { TargetContextSchema } from "./target-context.js";

/** Maximum characters a single bounded excerpt may carry into the model context. */
export const MAX_EXCERPT_CHARS = 1500;

/** Maximum lines a single `read_evidence_range` request may span. */
export const MAX_EVIDENCE_LINES = 200;

/**
 * Where inside a Raw Source an excerpt came from. Text sources address lines,
 * paginated sources address pages; a citation carries exactly one.
 */
export const EvidenceLocatorSchema = Type.Union([
	Type.Object({
		kind: Type.Literal("lines"),
		startLine: Type.Integer({ minimum: 1 }),
		endLine: Type.Integer({ minimum: 1 }),
	}),
	Type.Object({
		kind: Type.Literal("pages"),
		startPage: Type.Integer({ minimum: 1 }),
		endPage: Type.Integer({ minimum: 1 }),
	}),
]);

export type EvidenceLocator = Static<typeof EvidenceLocatorSchema>;

/**
 * The only currency in which the platform accepts a material claim.
 *
 * Every field is required because an answer that cannot name its knowledge space,
 * pack version, target, source type, revision, path, location and excerpt is not
 * an answer — it is model memory, which the platform refuses to publish.
 */
export const EvidenceCitationSchema = Type.Object({
	citationId: Type.String({ minLength: 1 }),
	knowledgeSpaceId: Type.String({ minLength: 1 }),
	domainPackId: Type.String({ minLength: 1 }),
	domainPackVersion: Type.String({ minLength: 1 }),
	targetContext: TargetContextSchema,
	sourceType: Type.String({
		minLength: 1,
		description: "One of the source types declared by the active Domain Pack manifest",
	}),
	sourceRevision: Type.String({
		minLength: 1,
		description: "Raw Source revision, or the SDK version for software sources",
	}),
	relativePath: Type.String({
		minLength: 1,
		description: "Path relative to the corpus root. Absolute paths and traversal are rejected.",
	}),
	contentHash: Type.String({ minLength: 16, description: "sha256 of the source file at the cited revision" }),
	locator: EvidenceLocatorSchema,
	boundedExcerpt: Type.String({ minLength: 1, maxLength: MAX_EXCERPT_CHARS }),
	excerptTruncated: Type.Boolean(),
	retrievalToolCallId: Type.String({
		minLength: 1,
		description: "Tool call that produced this citation, for trace replay",
	}),
	corpusRevision: Type.String({ minLength: 1 }),
	createdAt: Type.String({ minLength: 1 }),
});

export type EvidenceCitation = Static<typeof EvidenceCitationSchema>;

export const evidenceCitationValidator = createValidator(EvidenceCitationSchema, "EvidenceCitation");

/**
 * A claim the Agent wants to make, bound to the citations that support it.
 * `sourceType` conflicts are surfaced rather than resolved: when two authoritative
 * sources disagree the platform shows both.
 */
export const SupportedClaimSchema = Type.Object({
	claimId: Type.String({ minLength: 1 }),
	statement: Type.String({ minLength: 1 }),
	citationIds: Type.Array(Type.String({ minLength: 1 }), { minItems: 1 }),
	conflicting: Type.Boolean({ description: "True when the cited sources disagree and both were shown" }),
});

export type SupportedClaim = Static<typeof SupportedClaimSchema>;

export const supportedClaimValidator = createValidator(SupportedClaimSchema, "SupportedClaim");

export function locatorIsBounded(locator: EvidenceLocator, maxLines = MAX_EVIDENCE_LINES): boolean {
	if (locator.kind === "lines") {
		return locator.endLine >= locator.startLine && locator.endLine - locator.startLine + 1 <= maxLines;
	}
	return locator.endPage >= locator.startPage && locator.endPage - locator.startPage + 1 <= 20;
}

export function describeLocator(locator: EvidenceLocator): string {
	return locator.kind === "lines"
		? `L${locator.startLine}-${locator.endLine}`
		: `p.${locator.startPage}-${locator.endPage}`;
}
