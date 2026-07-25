import { type Static, Type } from "typebox";
import { EvidenceCitationSchema } from "./evidence.js";
import { createValidator, literalUnion } from "./platform.js";

export const PAGE_CHANGE_KINDS = ["create", "update", "delete"] as const;

export const ProposedPageChangeSchema = Type.Object({
	pageChangeId: Type.String({ minLength: 1 }),
	pageId: Type.String({ minLength: 1 }),
	templateId: Type.String({ minLength: 1 }),
	kind: literalUnion(PAGE_CHANGE_KINDS),
	/** Unified diff against the page at `baseWikiRevision`. Empty for `create`. */
	diff: Type.String(),
	/** Full proposed content, so review does not depend on diff reconstruction. */
	proposedContent: Type.String(),
	citationIds: Type.Array(Type.String({ minLength: 1 }), { minItems: 1 }),
	/** Review scopes this change falls under. All must be covered before publication. */
	reviewScopeIds: Type.Array(Type.String({ minLength: 1 }), { minItems: 1 }),
});

export type ProposedPageChange = Static<typeof ProposedPageChangeSchema>;

export const LINT_RULE_IDS = [
	"citation_present",
	"citation_resolves",
	"citation_revision_current",
	"frontmatter_complete",
	"required_sections_present",
	"internal_links_resolve",
	"no_cross_target_merge",
	"conflict_disclosed",
] as const;

export type LintRuleId = (typeof LINT_RULE_IDS)[number];

export const LintFindingSchema = Type.Object({
	rule: literalUnion(LINT_RULE_IDS),
	severity: Type.Union([Type.Literal("error"), Type.Literal("warning")]),
	pageChangeId: Type.Optional(Type.String()),
	message: Type.String({ minLength: 1 }),
});

export type LintFinding = Static<typeof LintFindingSchema>;

/**
 * A candidate Wiki change. It lives on an isolated branch and can never mutate the
 * Published Wiki: publication is a separate, human-authorized step. `lint` runs
 * deterministically before a human ever sees the proposal, so reviewers spend
 * their attention on judgment rather than on broken citations.
 */
export const WikiProposalSchema = Type.Object({
	proposalId: Type.String({ minLength: 1 }),
	batchId: Type.String({ minLength: 1 }),
	knowledgeSpaceId: Type.String({ minLength: 1 }),
	domainPackId: Type.String({ minLength: 1 }),
	domainPackVersion: Type.String({ minLength: 1 }),
	title: Type.String({ minLength: 1, maxLength: 200 }),
	rationale: Type.String({ minLength: 1 }),
	baseWikiRevision: Type.String({ minLength: 1 }),
	corpusRevision: Type.String({ minLength: 1 }),
	/** Anonymized signals that motivated this proposal. Reviewers see these, not chats. */
	signalIds: Type.Array(Type.String({ minLength: 1 })),
	pageChanges: Type.Array(ProposedPageChangeSchema, { minItems: 1 }),
	citations: Type.Array(EvidenceCitationSchema, { minItems: 1 }),
	lint: Type.Array(LintFindingSchema),
	status: Type.Union([
		Type.Literal("lint_failed"),
		Type.Literal("pending_review"),
		Type.Literal("changes_requested"),
		Type.Literal("rejected"),
		Type.Literal("accepted"),
		Type.Literal("published"),
		Type.Literal("superseded"),
	]),
	createdAt: Type.String({ minLength: 1 }),
});

export type WikiProposal = Static<typeof WikiProposalSchema>;

export const wikiProposalValidator = createValidator(WikiProposalSchema, "WikiProposal");

export const ReviewDecisionSchema = Type.Object({
	decisionId: Type.String({ minLength: 1 }),
	proposalId: Type.String({ minLength: 1 }),
	pageChangeId: Type.String({
		minLength: 1,
		description: "Decisions are made at page granularity, not batch granularity",
	}),
	reviewerId: Type.String({ minLength: 1 }),
	/** Scope the reviewer exercised. Must be one they hold and one the change requires. */
	reviewScopeId: Type.String({ minLength: 1 }),
	decision: Type.Union([Type.Literal("accept"), Type.Literal("reject"), Type.Literal("request_changes")]),
	comment: Type.Optional(Type.String({ maxLength: 4000 })),
	decidedAt: Type.String({ minLength: 1 }),
});

export type ReviewDecision = Static<typeof ReviewDecisionSchema>;

export const reviewDecisionValidator = createValidator(ReviewDecisionSchema, "ReviewDecision");

export const ProposalBatchSchema = Type.Object({
	batchId: Type.String({ minLength: 1 }),
	knowledgeSpaceId: Type.String({ minLength: 1 }),
	title: Type.String({ minLength: 1 }),
	proposalIds: Type.Array(Type.String({ minLength: 1 }), { minItems: 1 }),
	createdAt: Type.String({ minLength: 1 }),
});

export type ProposalBatch = Static<typeof ProposalBatchSchema>;

/**
 * Scope coverage check. A cross-scope proposal needs a decision from a reviewer
 * holding each required scope; the space owner holds every scope implicitly.
 */
export function uncoveredReviewScopes(pageChange: ProposedPageChange, decisions: readonly ReviewDecision[]): string[] {
	const accepted = new Set(
		decisions
			.filter((decision) => decision.pageChangeId === pageChange.pageChangeId && decision.decision === "accept")
			.map((decision) => decision.reviewScopeId),
	);
	return pageChange.reviewScopeIds.filter((scopeId) => !accepted.has(scopeId));
}

export function proposalIsPublishable(proposal: WikiProposal, decisions: readonly ReviewDecision[]): boolean {
	if (proposal.lint.some((finding) => finding.severity === "error")) {
		return false;
	}
	if (decisions.some((decision) => decision.proposalId === proposal.proposalId && decision.decision !== "accept")) {
		return false;
	}
	return proposal.pageChanges.every((pageChange) => uncoveredReviewScopes(pageChange, decisions).length === 0);
}
