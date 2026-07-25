import type { EvidenceCitation, TargetContext, ToolError } from "@wiki-platform/contracts";
import { isAuthoritative, isSdkVersioned } from "./source-authority.js";

export interface EvidenceProblem {
	readonly code: ToolError["code"];
	readonly message: string;
	readonly citationId?: string;
}

/**
 * The rules that stop a fluent answer from being a wrong one.
 *
 * Every check here exists because the failure it prevents is invisible in the
 * prose: an answer that quietly mixes two device families, or two SDK versions,
 * reads exactly like a correct answer. Only the citation metadata reveals it, so
 * the metadata is what gets validated.
 */
export function validateCitation(citation: EvidenceCitation, target: TargetContext): EvidenceProblem[] {
	const problems: EvidenceProblem[] = [];

	if (citation.targetContext.targetId !== target.targetId) {
		problems.push({
			code: "CROSS_TARGET_CONTAMINATION",
			citationId: citation.citationId,
			message: `Citation is for target "${citation.targetContext.targetId}" but the session is pinned to "${target.targetId}"`,
		});
	}

	const citationFamily = citation.targetContext.attributes.family;
	const targetFamily = target.attributes.family;
	if (citationFamily && targetFamily && citationFamily !== targetFamily) {
		problems.push({
			code: "CROSS_TARGET_CONTAMINATION",
			citationId: citation.citationId,
			message: `Evidence from family "${citationFamily}" cannot support a claim about family "${targetFamily}" without explicit compatibility evidence`,
		});
	}

	if (isSdkVersioned(citation.sourceType)) {
		const targetSdk = target.attributes.sdkVersion;
		if (targetSdk && citation.sourceRevision !== targetSdk) {
			problems.push({
				code: "REVISION_MISMATCH",
				citationId: citation.citationId,
				message: `SDK evidence is from version "${citation.sourceRevision}" but the session is pinned to "${targetSdk}"`,
			});
		}
	}

	if (citation.corpusRevision !== target.corpusRevision) {
		problems.push({
			code: "REVISION_MISMATCH",
			citationId: citation.citationId,
			message: "Citation was produced against a different Corpus Revision than the session is pinned to",
		});
	}

	return problems;
}

/**
 * Checks that each claim is backed by a source type allowed to settle it.
 *
 * An SDK example that contradicts a datasheet limit does not win; it is not even
 * eligible. `NO_AUTHORITATIVE_SOURCE` is reported as `CONTEXT_INCOMPLETE` because
 * missing evidence means unresolved, never unsupported.
 */
export function validateClaimAuthority(claimClass: string, citations: readonly EvidenceCitation[]): EvidenceProblem[] {
	if (citations.length === 0) {
		return [{ code: "CONTEXT_INCOMPLETE", message: `No evidence was gathered for a "${claimClass}" claim` }];
	}

	const authoritative = citations.filter((citation) => isAuthoritative(citation.sourceType, claimClass));
	if (authoritative.length === 0) {
		const offered = [...new Set(citations.map((citation) => citation.sourceType))].join(", ");
		return [
			{
				code: "SOURCE_TYPE_NOT_AUTHORITATIVE",
				message: `A "${claimClass}" claim cannot rest on ${offered || "no source"}. Missing authoritative evidence means the question is unresolved, not that the feature is unsupported.`,
			},
		];
	}

	return [];
}

export interface ConflictGroup {
	readonly claimClass: string;
	readonly citations: readonly EvidenceCitation[];
}

/**
 * Groups authoritative citations that disagree so both can be shown.
 *
 * The platform never picks a winner between two authoritative sources on the
 * user's behalf. Two citations of the same claim class from *different* source
 * types, both authoritative, are surfaced together and marked conflicting.
 */
export function detectConflicts(claimClass: string, citations: readonly EvidenceCitation[]): ConflictGroup | undefined {
	const authoritative = citations.filter((citation) => isAuthoritative(citation.sourceType, claimClass));
	const distinctSourceTypes = new Set(authoritative.map((citation) => citation.sourceType));
	if (distinctSourceTypes.size < 2) {
		return undefined;
	}
	return { claimClass, citations: authoritative };
}

/** True when a set of citations may be combined into a single claim. */
export function citationsAreCombinable(citations: readonly EvidenceCitation[]): boolean {
	if (citations.length < 2) {
		return true;
	}
	const [first, ...rest] = citations;
	return rest.every(
		(citation) =>
			citation.targetContext.targetId === first.targetContext.targetId &&
			citation.targetContext.attributes.family === first.targetContext.attributes.family &&
			citation.corpusRevision === first.corpusRevision,
	);
}
