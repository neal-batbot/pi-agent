import { type Static, Type } from "typebox";
import { createValidator, literalUnion, PLATFORM_CONTRACT_VERSION } from "./platform.js";
import { KNOWLEDGE_TOOL_NAMES } from "./tools.js";

const SEMVER = "^\\d+\\.\\d+\\.\\d+(?:[-+][0-9A-Za-z.-]+)?$";

/**
 * A source type the pack recognises as potential evidence, plus the classes of
 * fact it is authoritative for. The platform never ranks source types itself —
 * "newest wins" is a domain decision, and for hardware documentation it is wrong.
 */
export const SourceTypeDeclarationSchema = Type.Object({
	id: Type.String({ minLength: 1 }),
	label: Type.String({ minLength: 1 }),
	/** Claim classes this source type may support, e.g. "electrical", "register", "api". */
	authoritativeFor: Type.Array(Type.String({ minLength: 1 }), { minItems: 1 }),
	/** True when this source type is versioned by an SDK version rather than a document revision. */
	versionedBySdk: Type.Boolean({ default: false }),
	paginated: Type.Boolean({ default: false, description: "Cite by page range instead of line range" }),
});

export type SourceTypeDeclaration = Static<typeof SourceTypeDeclarationSchema>;

/** One facet of a Target Context, e.g. `family` or `sdkVersion`. */
export const TargetAttributeDeclarationSchema = Type.Object({
	key: Type.String({ minLength: 1, pattern: "^[a-z][a-zA-Z0-9]*$" }),
	label: Type.String({ minLength: 1 }),
	required: Type.Boolean({ default: false }),
	/** When true, two targets differing on this attribute may never share evidence. */
	isolating: Type.Boolean({ default: false }),
});

export type TargetAttributeDeclaration = Static<typeof TargetAttributeDeclarationSchema>;

export const WikiPageTemplateSchema = Type.Object({
	id: Type.String({ minLength: 1 }),
	label: Type.String({ minLength: 1 }),
	/** Frontmatter keys every page of this template must carry. */
	requiredFrontmatter: Type.Array(Type.String({ minLength: 1 })),
	/** Heading names the lint step requires, in order. */
	requiredSections: Type.Array(Type.String({ minLength: 1 })),
});

export type WikiPageTemplate = Static<typeof WikiPageTemplateSchema>;

export const ReviewScopeDeclarationSchema = Type.Object({
	id: Type.String({ minLength: 1 }),
	label: Type.String({ minLength: 1 }),
	description: Type.String({ minLength: 1 }),
});

export type ReviewScopeDeclaration = Static<typeof ReviewScopeDeclarationSchema>;

/**
 * The platform-facing manifest of a Domain Pack.
 *
 * The pack itself is a Pi Package (extensions/, skills/, prompts/) — Pi loads
 * those natively. This manifest is the *additional* declaration the control plane
 * needs in order to validate targets, citations, review routing and pack upgrades
 * without importing a single line of domain code.
 */
export const DomainPackManifestSchema = Type.Object({
	packId: Type.String({ minLength: 1, pattern: "^[a-z][a-z0-9-]*$" }),
	packVersion: Type.String({ pattern: SEMVER }),
	platformContractVersion: Type.String({ pattern: SEMVER }),
	label: Type.String({ minLength: 1 }),
	description: Type.String({ minLength: 1 }),
	sourceTypes: Type.Array(SourceTypeDeclarationSchema, { minItems: 1 }),
	targetAttributes: Type.Array(TargetAttributeDeclarationSchema, { minItems: 1 }),
	/** Claim classes the pack's classifier can emit; every one must be covered by a source type. */
	claimClasses: Type.Array(Type.String({ minLength: 1 }), { minItems: 1 }),
	registeredTools: Type.Array(literalUnion(KNOWLEDGE_TOOL_NAMES), { minItems: 1 }),
	wikiPageTemplates: Type.Array(WikiPageTemplateSchema, { minItems: 1 }),
	reviewScopes: Type.Array(ReviewScopeDeclarationSchema, { minItems: 1 }),
	/** Pack versions this one can be upgraded from without rebuilding the Retrieval Projection. */
	upgradableFrom: Type.Array(Type.String({ pattern: SEMVER }), { default: [] }),
	retrieval: Type.Object({
		/** Identifier of the Retrieval Projection this pack expects, checked against the service. */
		projectionId: Type.String({ minLength: 1 }),
		minimumCorpusSchemaVersion: Type.Integer({ minimum: 1 }),
	}),
});

export type DomainPackManifest = Static<typeof DomainPackManifestSchema>;

export const domainPackManifestValidator = createValidator(DomainPackManifestSchema, "DomainPackManifest");

export interface ManifestCompatibilityProblem {
	readonly code:
		| "PLATFORM_VERSION_MISMATCH"
		| "CLAIM_CLASS_UNCOVERED"
		| "ISOLATING_ATTRIBUTE_MISSING"
		| "SDK_SOURCE_WITHOUT_VERSION_ATTRIBUTE";
	readonly message: string;
}

/**
 * Semantic checks that a JSON-schema pass cannot express. Run at pack activation:
 * a pack that declares a claim class no source type can support would silently
 * produce unanswerable questions.
 */
export function checkManifestCompatibility(
	manifest: DomainPackManifest,
	platformVersion = PLATFORM_CONTRACT_VERSION,
): ManifestCompatibilityProblem[] {
	const problems: ManifestCompatibilityProblem[] = [];

	if (manifest.platformContractVersion !== platformVersion) {
		problems.push({
			code: "PLATFORM_VERSION_MISMATCH",
			message: `Pack targets platform contract ${manifest.platformContractVersion}, this platform provides ${platformVersion}`,
		});
	}

	const covered = new Set(manifest.sourceTypes.flatMap((sourceType) => sourceType.authoritativeFor));
	for (const claimClass of manifest.claimClasses) {
		if (!covered.has(claimClass)) {
			problems.push({
				code: "CLAIM_CLASS_UNCOVERED",
				message: `No source type is authoritative for claim class "${claimClass}"`,
			});
		}
	}

	if (!manifest.targetAttributes.some((attribute) => attribute.isolating)) {
		problems.push({
			code: "ISOLATING_ATTRIBUTE_MISSING",
			message:
				"At least one target attribute must be isolating, otherwise evidence from unrelated targets can be merged",
		});
	}

	if (
		manifest.sourceTypes.some((sourceType) => sourceType.versionedBySdk) &&
		!manifest.targetAttributes.some((attribute) => attribute.key === "sdkVersion")
	) {
		problems.push({
			code: "SDK_SOURCE_WITHOUT_VERSION_ATTRIBUTE",
			message: 'A source type is versioned by SDK but no "sdkVersion" target attribute is declared',
		});
	}

	return problems;
}
