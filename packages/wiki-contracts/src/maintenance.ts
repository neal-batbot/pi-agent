import { type Static, Type } from "typebox";
import { createValidator, literalUnion } from "./platform.js";
import { TargetContextSchema } from "./target-context.js";

export const MAINTENANCE_SIGNAL_KINDS = [
	"missing_knowledge",
	"contradiction",
	"stale_content",
	"weak_linkage",
	"low_confidence_synthesis",
	"user_reported_problem",
	"negative_feedback",
] as const;

export type MaintenanceSignalKind = (typeof MAINTENANCE_SIGNAL_KINDS)[number];

/**
 * A Maintenance Signal is a *pointer at a gap*, never a fact.
 *
 * Deliberately anonymized at creation time, not at read time: it carries no user
 * id, no session id and no verbatim user text. That is what lets the platform keep
 * signals after a user deletes their session, and lets Reviewers see the backlog
 * without ever seeing a private conversation. The `topic` is a short
 * machine-generated descriptor, not the user's question.
 */
export const MaintenanceSignalSchema = Type.Object({
	signalId: Type.String({ minLength: 1 }),
	knowledgeSpaceId: Type.String({ minLength: 1 }),
	domainPackId: Type.String({ minLength: 1 }),
	domainPackVersion: Type.String({ minLength: 1 }),
	kind: literalUnion(MAINTENANCE_SIGNAL_KINDS),
	/** Target the gap concerns, when one was confirmed. Absent for space-wide gaps. */
	targetContext: Type.Optional(TargetContextSchema),
	/** Short machine-written topic descriptor, e.g. "adc-trigger-source". Never user prose. */
	topic: Type.String({ minLength: 1, maxLength: 120 }),
	/** What evidence was looked for and not found, in the pack's own vocabulary. */
	missingEvidence: Type.Array(Type.String({ minLength: 1, maxLength: 200 }), { maxItems: 10 }),
	/** Wiki pages that would likely need to change. Empty when the gap has no home yet. */
	affectedPageIds: Type.Array(Type.String({ minLength: 1 }), { maxItems: 20 }),
	/** Rises as duplicate signals are folded in; drives the maintenance-cycle threshold. */
	weight: Type.Integer({ minimum: 1 }),
	/** Stable hash of (space, pack, kind, target, topic) used to deduplicate. */
	dedupeKey: Type.String({ minLength: 1 }),
	corpusRevision: Type.String({ minLength: 1 }),
	createdAt: Type.String({ minLength: 1 }),
	lastSeenAt: Type.String({ minLength: 1 }),
	status: Type.Union([
		Type.Literal("open"),
		Type.Literal("in_cycle"),
		Type.Literal("proposed"),
		Type.Literal("dismissed"),
	]),
});

export type MaintenanceSignal = Static<typeof MaintenanceSignalSchema>;

export const maintenanceSignalValidator = createValidator(MaintenanceSignalSchema, "MaintenanceSignal");

/**
 * Deterministic dedupe key. Two signals about the same gap on the same target must
 * collapse, otherwise one noisy question floods the maintenance backlog.
 */
export function maintenanceDedupeKey(input: {
	knowledgeSpaceId: string;
	domainPackId: string;
	kind: MaintenanceSignalKind;
	targetId?: string;
	topic: string;
}): string {
	return [
		input.knowledgeSpaceId,
		input.domainPackId,
		input.kind,
		input.targetId ?? "-",
		input.topic.trim().toLowerCase(),
	].join("::");
}

/** Guard against a signal accidentally carrying conversation text. */
export function containsLikelyUserProse(topic: string): boolean {
	return topic.trim().split(/\s+/).length > 8 || /[?？。！]/.test(topic);
}
