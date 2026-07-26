import { type Static, Type } from "typebox";
import { EvidenceCitationSchema } from "./evidence.js";
import { createValidator, literalUnion } from "./platform.js";

/**
 * The structured, read-only capability surface a Domain Pack must implement.
 *
 * These names are domain-neutral capabilities, not MCU concepts: every pack
 * resolves a target, searches the Wiki, searches evidence, reads a bounded range,
 * expands dependencies and reports unresolved questions. The worker enforces this
 * list as an allowlist, so a pack cannot smuggle in a shell or a file writer.
 */
export const KNOWLEDGE_TOOL_NAMES = [
	"resolve_target",
	"search_wiki",
	"read_wiki_page",
	"write_wiki_page",
	"search_evidence",
	"read_evidence_range",
	"get_dependency_context",
	"report_unresolved",
] as const;

export type KnowledgeToolName = (typeof KNOWLEDGE_TOOL_NAMES)[number];

export function isKnowledgeToolName(value: unknown): value is KnowledgeToolName {
	return typeof value === "string" && (KNOWLEDGE_TOOL_NAMES as readonly string[]).includes(value);
}

/**
 * Tools that Pi ships and the platform must never expose to an ordinary user.
 * Kept as an explicit denylist so a regression is caught by name, not by absence.
 */
export const FORBIDDEN_TOOL_NAMES = ["bash", "read", "write", "edit", "grep", "find", "ls"] as const;

export const TOOL_ERROR_CODES = [
	"CONTEXT_INCOMPLETE",
	"TARGET_UNRESOLVED",
	"TARGET_AMBIGUOUS",
	"MODEL_NOT_FOUND",
	"PATH_REJECTED",
	"RANGE_UNBOUNDED",
	"REVISION_MISMATCH",
	"SOURCE_TYPE_NOT_AUTHORITATIVE",
	"CROSS_TARGET_CONTAMINATION",
	"TOOL_BUDGET_EXHAUSTED",
	"OUTPUT_BUDGET_EXCEEDED",
	"TURN_DEADLINE_EXCEEDED",
	"RETRIEVAL_UNAVAILABLE",
	"TOOL_NOT_PERMITTED",
	"INVALID_REQUEST",
] as const;

export type ToolErrorCode = (typeof TOOL_ERROR_CODES)[number];

export function isToolErrorCode(value: unknown): value is ToolErrorCode {
	return typeof value === "string" && (TOOL_ERROR_CODES as readonly string[]).includes(value);
}

export const ToolErrorSchema = Type.Object({
	code: literalUnion(TOOL_ERROR_CODES),
	message: Type.String({ minLength: 1 }),
	details: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
	/** What the Agent could do next. Empty means the question is genuinely unresolved. */
	remedies: Type.Optional(Type.Array(Type.String(), { maxItems: 5 })),
});

export type ToolError = Static<typeof ToolErrorSchema>;

/**
 * Every knowledge tool returns this envelope. The uniform shape lets the worker
 * harvest citations, enforce output budgets and detect `context_incomplete`
 * without knowing which pack produced the result.
 */
export const ToolResponseEnvelopeSchema = Type.Object({
	ok: Type.Boolean(),
	tool: Type.String({ minLength: 1 }),
	toolCallId: Type.String({ minLength: 1 }),
	schemaVersion: Type.Integer({ minimum: 1 }),
	corpusRevision: Type.String({ minLength: 1 }),
	domainPackVersion: Type.String({ minLength: 1 }),
	data: Type.Optional(Type.Unknown()),
	citations: Type.Array(EvidenceCitationSchema, { default: [] }),
	truncated: Type.Boolean({ default: false }),
	error: Type.Optional(ToolErrorSchema),
	durationMs: Type.Integer({ minimum: 0 }),
});

export type ToolResponseEnvelope<TData = unknown> = Omit<Static<typeof ToolResponseEnvelopeSchema>, "data"> & {
	data?: TData;
};

export const toolResponseEnvelopeValidator = createValidator(ToolResponseEnvelopeSchema, "ToolResponseEnvelope");

export function toolFailure(
	tool: string,
	toolCallId: string,
	error: ToolError,
	context: { corpusRevision: string; domainPackVersion: string; durationMs: number },
): ToolResponseEnvelope<never> {
	return {
		ok: false,
		tool,
		toolCallId,
		schemaVersion: 1,
		corpusRevision: context.corpusRevision,
		domainPackVersion: context.domainPackVersion,
		citations: [],
		truncated: false,
		error,
		durationMs: context.durationMs,
	};
}

export function toolSuccess<TData>(
	tool: string,
	toolCallId: string,
	data: TData,
	context: {
		corpusRevision: string;
		domainPackVersion: string;
		durationMs: number;
		citations?: ToolResponseEnvelope["citations"];
		truncated?: boolean;
	},
): ToolResponseEnvelope<TData> {
	return {
		ok: true,
		tool,
		toolCallId,
		schemaVersion: 1,
		corpusRevision: context.corpusRevision,
		domainPackVersion: context.domainPackVersion,
		data,
		citations: context.citations ?? [],
		truncated: context.truncated ?? false,
		durationMs: context.durationMs,
	};
}
