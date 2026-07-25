import { type Static, Type } from "typebox";
import { createValidator } from "./platform.js";

/**
 * A Target Context is the confirmed domain subject plus the source versions that
 * govern retrieval inside a Knowledge Session.
 *
 * The platform stays domain-neutral: it knows a target has a stable id, a human
 * label, a pinned source revision, and an open bag of `attributes`. Which
 * attribute keys exist ("family", "model", "sdkVersion", …), which are required,
 * and what they mean is declared by the active Domain Pack's manifest. No MCU or
 * DSP vocabulary appears here.
 */
export const TargetContextSchema = Type.Object({
	targetId: Type.String({
		minLength: 1,
		description: "Stable identifier of the resolved subject within the Domain Pack's namespace",
	}),
	label: Type.String({ minLength: 1, description: "Human-readable name shown in the UI" }),
	attributes: Type.Record(Type.String(), Type.String(), {
		description:
			"Domain-declared target facets, e.g. family/model/sdkVersion. Keys are validated against the Domain Pack manifest.",
	}),
	sourceRevision: Type.String({
		minLength: 1,
		description: "Pinned Raw Source revision that evidence for this target must belong to",
	}),
	corpusRevision: Type.String({ minLength: 1, description: "Retrieval Projection revision used to locate evidence" }),
	confirmed: Type.Boolean({ description: "False while the target is a proposal awaiting user confirmation" }),
});

export type TargetContext = Static<typeof TargetContextSchema>;

export const targetContextValidator = createValidator(TargetContextSchema, "TargetContext");

/**
 * Result of resolving a user's phrasing to a target. `ambiguous` is a first-class
 * outcome: the platform asks rather than silently picking a best match.
 */
export const TargetResolutionSchema = Type.Union([
	Type.Object({
		status: Type.Literal("resolved"),
		target: TargetContextSchema,
	}),
	Type.Object({
		status: Type.Literal("ambiguous"),
		candidates: Type.Array(TargetContextSchema, { minItems: 1, maxItems: 20 }),
		question: Type.String({ minLength: 1, description: "Question to put to the user to disambiguate" }),
	}),
	Type.Object({
		status: Type.Literal("unknown"),
		query: Type.String(),
		suggestions: Type.Array(Type.String(), { maxItems: 20 }),
	}),
]);

export type TargetResolution = Static<typeof TargetResolutionSchema>;

export const targetResolutionValidator = createValidator(TargetResolutionSchema, "TargetResolution");

/**
 * An explicit multi-target session context. Evidence for each target is retrieved
 * and cited separately; the platform never merges excerpts across members.
 */
export const ComparisonContextSchema = Type.Object({
	targets: Type.Array(TargetContextSchema, { minItems: 2, maxItems: 5 }),
});

export type ComparisonContext = Static<typeof ComparisonContextSchema>;

export const comparisonContextValidator = createValidator(ComparisonContextSchema, "ComparisonContext");

/** True when two targets may not have their evidence combined into one claim. */
export function targetsAreDisjoint(left: TargetContext, right: TargetContext): boolean {
	if (left.targetId !== right.targetId) {
		return true;
	}
	if (left.sourceRevision !== right.sourceRevision) {
		return true;
	}
	return left.corpusRevision !== right.corpusRevision;
}
