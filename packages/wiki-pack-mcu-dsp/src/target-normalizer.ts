import type { TargetContext } from "@wiki-platform/contracts";
import type { FacetsResult, ResolveResult } from "@wiki-platform/retrieval-client";

/**
 * Normalizes whatever the user typed into something the corpus can resolve.
 *
 * Users write `ns800rt1025`, `NS800RT1025-DQFCY2`, `RT1025`, or paste a line from
 * a BOM. Normalization is deliberately narrow — uppercase and trim — because
 * guessing a prefix would risk resolving to the wrong device, and resolving to the
 * wrong device silently is the failure mode this whole system exists to prevent.
 */
export function normalizeModelInput(raw: string): string {
	return raw
		.trim()
		.toUpperCase()
		.replace(/\s+/g, "")
		.replace(/[，,;；]$/, "");
}

/** Pulls a plausible model token out of a free-text question. */
export function extractModelCandidates(question: string): string[] {
	const matches = question.toUpperCase().matchAll(/\bNS800RT[0-9A-Z]*(?:-[0-9A-Z]+)?\b/g);
	return [...new Set([...matches].map((match) => match[0]))];
}

export interface BuildTargetInput {
	readonly resolved: ResolveResult;
	readonly facets: FacetsResult;
	readonly corpusRevision: string;
	/** SDK version the user confirmed, when they named one. */
	readonly requestedSdkVersion?: string;
	/** Document revision the user confirmed, when they named one. */
	readonly requestedRevision?: string;
}

export interface TargetBuildResult {
	readonly target: TargetContext;
	/** Questions that must be answered before the target counts as confirmed. */
	readonly clarifications: readonly string[];
}

/**
 * Builds a Target Context, and reports what still needs confirming.
 *
 * `confirmed` is false whenever a version axis has more than one option and the
 * user has not chosen: answering an SDK question against an arbitrary one of three
 * SDK versions is worse than asking which one.
 */
export function buildTargetContext(input: BuildTargetInput): TargetBuildResult {
	const { resolved, facets } = input;
	const clarifications: string[] = [];

	const sdkVersion = pickVersion(input.requestedSdkVersion, facets.sdk_versions);
	if (!sdkVersion && facets.sdk_versions.length > 1) {
		clarifications.push(`Which SDK version applies? Available: ${facets.sdk_versions.join(", ")}`);
	}

	const revision = pickVersion(input.requestedRevision, facets.revisions);
	if (!revision && facets.revisions.length > 1) {
		clarifications.push(`Which document revision applies? Available: ${facets.revisions.join(", ")}`);
	}

	if (resolved.match_kind === "family") {
		clarifications.push(
			`"${resolved.normalized}" matched the ${resolved.match.family} family rather than one device. ` +
				`Family-level material only applies to a specific model with explicit compatibility evidence. Which model? Available: ${facets.models.slice(0, 10).join(", ")}`,
		);
	}

	const attributes: Record<string, string> = { family: resolved.match.family, model: resolved.match.base_model };
	if (sdkVersion) {
		attributes.sdkVersion = sdkVersion;
	}
	if (resolved.match_kind === "full_model") {
		attributes.fullModel = resolved.match.full_model;
		attributes.package = resolved.match.package;
	}

	return {
		target: {
			targetId: resolved.match.base_model,
			label: `${resolved.match.base_model} (${resolved.match.family})`,
			attributes,
			sourceRevision: revision ?? facets.revisions[0] ?? "unspecified",
			corpusRevision: input.corpusRevision,
			confirmed: clarifications.length === 0,
		},
		clarifications,
	};
}

/**
 * Picks a version: the requested one when it exists, the only one when there is
 * exactly one, and nothing otherwise. Never "the newest" — for hardware
 * documentation, newest is not a synonym for applicable.
 */
function pickVersion(requested: string | undefined, available: readonly string[]): string | undefined {
	if (requested && available.includes(requested)) {
		return requested;
	}
	if (requested) {
		return undefined;
	}
	return available.length === 1 ? available[0] : undefined;
}
