import { MAX_EVIDENCE_LINES } from "./evidence.js";
import { isKnowledgeToolName, type KnowledgeToolName, type ToolError } from "./tools.js";

/** Wall-clock a single turn may occupy. */
export const DEFAULT_TURN_DEADLINE_MS = 120_000;

/** Tool calls a single turn may make. */
export const DEFAULT_TOOL_CALL_BUDGET = 12;

/** Bytes of tool output a single turn may push into the model context. */
export const DEFAULT_OUTPUT_BUDGET_BYTES = 256 * 1024;

/** Largest `limit` any search tool may request in one call. */
export const MAX_SEARCH_LIMIT = 20;

const WINDOWS_DRIVE = /^[a-zA-Z]:/;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/**
 * Whether a path may be handed to the Retrieval Service.
 *
 * Deliberately a whitelist of shape rather than a blacklist of tricks: the path
 * must be relative, contain no traversal segment, no control characters, no
 * Windows drive letter, no UNC prefix and no URL scheme. Resolution against the
 * corpus root still happens server-side; this is the cheap first gate that runs in
 * the Agent process before any I/O.
 */
export function isSafeCorpusRelativePath(value: unknown): value is string {
	if (typeof value !== "string" || value.length === 0 || value.length > 1024) {
		return false;
	}
	if (CONTROL_CHARS.test(value)) {
		return false;
	}
	if (value.startsWith("/") || value.startsWith("\\") || WINDOWS_DRIVE.test(value)) {
		return false;
	}
	if (value.includes("://")) {
		return false;
	}
	const segments = value.split(/[/\\]/);
	return segments.every((segment) => segment !== ".." && segment !== "" && segment !== ".");
}

export interface ToolCallEvaluation {
	readonly tool: string;
	readonly args: Readonly<Record<string, unknown>>;
	/** Corpus revision pinned to the Knowledge Session. */
	readonly pinnedCorpusRevision: string;
	/** Tool calls already spent this turn. */
	readonly toolCallsUsed: number;
	readonly toolCallBudget: number;
	/** Milliseconds remaining in the turn's wall-clock budget. */
	readonly remainingMs: number;
}

export type ToolCallVerdict =
	| { readonly allowed: true; readonly tool: KnowledgeToolName }
	| { readonly allowed: false; readonly error: ToolError };

/**
 * The single gate every tool call passes through, in both the extension's
 * `tool_call` hook and the worker's `beforeToolCall`. Keeping it a pure function
 * with no I/O is what makes it exhaustively table-testable — and what makes the
 * two enforcement points provably identical rather than merely similar.
 */
export function evaluateToolCall(evaluation: ToolCallEvaluation): ToolCallVerdict {
	const { tool, args } = evaluation;

	if (!isKnowledgeToolName(tool)) {
		return block("TOOL_NOT_PERMITTED", `Tool "${tool}" is not part of the knowledge tool surface`);
	}

	if (evaluation.remainingMs <= 0) {
		return block("TURN_DEADLINE_EXCEEDED", "The turn's wall-clock budget is exhausted");
	}

	if (evaluation.toolCallsUsed >= evaluation.toolCallBudget) {
		return block("TOOL_BUDGET_EXHAUSTED", `This turn already used its ${evaluation.toolCallBudget} tool calls`, [
			"Answer from the evidence already gathered, or call report_unresolved",
		]);
	}

	const requestedRevision = args.corpusRevision;
	if (typeof requestedRevision === "string" && requestedRevision !== evaluation.pinnedCorpusRevision) {
		return block(
			"REVISION_MISMATCH",
			`Corpus revision "${requestedRevision}" does not match the revision pinned to this session`,
		);
	}

	if ("path" in args && !isSafeCorpusRelativePath(args.path)) {
		return block("PATH_REJECTED", "Path must be relative to the corpus root and free of traversal segments");
	}

	if ("limit" in args) {
		const limit = args.limit;
		if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > MAX_SEARCH_LIMIT) {
			return block("INVALID_REQUEST", `limit must be an integer between 1 and ${MAX_SEARCH_LIMIT}`);
		}
	}

	if ("startLine" in args || "endLine" in args) {
		const rangeError = checkLineRange(args.startLine, args.endLine);
		if (rangeError) {
			return rangeError;
		}
	}

	return { allowed: true, tool };
}

function checkLineRange(startLine: unknown, endLine: unknown): { allowed: false; error: ToolError } | undefined {
	if (
		typeof startLine !== "number" ||
		typeof endLine !== "number" ||
		!Number.isInteger(startLine) ||
		!Number.isInteger(endLine)
	) {
		return block("RANGE_UNBOUNDED", "Both startLine and endLine are required and must be integers");
	}
	if (startLine < 1 || endLine < startLine) {
		return block(
			"INVALID_REQUEST",
			"endLine must be greater than or equal to startLine, and startLine must be at least 1",
		);
	}
	if (endLine - startLine + 1 > MAX_EVIDENCE_LINES) {
		return block("RANGE_UNBOUNDED", `A single read may span at most ${MAX_EVIDENCE_LINES} lines`, [
			"Narrow the range, then read the next window if needed",
		]);
	}
	return undefined;
}

function block(code: ToolError["code"], message: string, remedies?: string[]): { allowed: false; error: ToolError } {
	return { allowed: false, error: remedies ? { code, message, remedies } : { code, message } };
}

/**
 * Which source types may support a claim of the given class, per the pack manifest.
 * Returns an empty array when nothing is authoritative — the caller must then
 * report the question unresolved rather than reaching for a weaker source.
 */
export function allowedSourceTypesForClaim(
	claimClass: string,
	sourceTypes: readonly { readonly id: string; readonly authoritativeFor: readonly string[] }[],
): string[] {
	return sourceTypes
		.filter((sourceType) => sourceType.authoritativeFor.includes(claimClass))
		.map((sourceType) => sourceType.id);
}
