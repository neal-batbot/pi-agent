import { type Static, Type } from "typebox";
import { literalUnion } from "./platform.js";

/**
 * The repository capability surface a Domain Pack must implement.
 */
export const KNOWLEDGE_TOOL_NAMES = ["bash", "read", "write", "edit"] as const;

export type KnowledgeToolName = (typeof KNOWLEDGE_TOOL_NAMES)[number];

export function isKnowledgeToolName(value: unknown): value is KnowledgeToolName {
	return typeof value === "string" && (KNOWLEDGE_TOOL_NAMES as readonly string[]).includes(value);
}

/**
 * Tools that Pi ships and the platform must never expose to an ordinary user.
 * Kept as an explicit denylist so a regression is caught by name, not by absence.
 */
export const FORBIDDEN_TOOL_NAMES = ["grep", "find", "ls"] as const;

export const TOOL_ERROR_CODES = [
	"OUTPUT_BUDGET_EXCEEDED",
	"TURN_DEADLINE_EXCEEDED",
	"TOOL_NOT_PERMITTED",
	"INVALID_REQUEST",
] as const;

export type ToolErrorCode = (typeof TOOL_ERROR_CODES)[number];

export function isToolErrorCode(value: unknown): value is ToolErrorCode {
	return typeof value === "string" && (TOOL_ERROR_CODES as readonly string[]).includes(value);
}

const USER_FACING_ERROR_CODES: readonly ToolErrorCode[] = ["TOOL_NOT_PERMITTED", "INVALID_REQUEST"];

/** Whether an error steers the Agent rather than telling the reader something. */
export function isFlowControlError(code: ToolErrorCode): boolean {
	return !USER_FACING_ERROR_CODES.includes(code);
}

export const ToolErrorSchema = Type.Object({
	code: literalUnion(TOOL_ERROR_CODES),
	message: Type.String({ minLength: 1 }),
	details: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
	/** What the Agent could do next. Empty means the question is genuinely unresolved. */
	remedies: Type.Optional(Type.Array(Type.String(), { maxItems: 5 })),
});

export type ToolError = Static<typeof ToolErrorSchema>;
