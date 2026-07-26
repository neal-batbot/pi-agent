import type { AgentToolResult } from "@earendil-works/pi-agent-core";
import {
	type EvidenceCitation,
	type EvidenceLocator,
	MAX_EXCERPT_CHARS,
	type ToolError,
	type ToolResponseEnvelope,
	toolFailure,
	toolSuccess,
} from "@wiki-platform/contracts";
import { RetrievalError, type SearchHit } from "@wiki-platform/retrieval-client";
import type { PackHost } from "../host.js";
import { TargetRequiredError, WikiTemplateValidationError } from "../host.js";
import { normalizeSourceType, PACK_ID, PACK_VERSION } from "../source-authority.js";

export type ToolEnvelopeResult = AgentToolResult<ToolResponseEnvelope>;

/**
 * Wraps a tool body so every outcome — success, domain error, unexpected throw —
 * reaches the model as the same envelope.
 *
 * A tool that throws gives the model a stack trace it cannot act on. A tool that
 * returns a coded error gives it a decision: retry differently, or report the
 * question unresolved. Every failure here is the second kind.
 */
export async function runTool<TData>(
	host: PackHost,
	tool: string,
	toolCallId: string,
	body: () => Promise<{ data: TData; citations?: EvidenceCitation[]; truncated?: boolean; summary: string }>,
): Promise<ToolEnvelopeResult> {
	const startedAt = Date.now();
	const context = { corpusRevision: host.corpusRevision, domainPackVersion: PACK_VERSION };

	try {
		const outcome = await body();
		const envelope = toolSuccess(tool, toolCallId, outcome.data, {
			...context,
			durationMs: Date.now() - startedAt,
			citations: outcome.citations ?? [],
			truncated: outcome.truncated ?? false,
		});
		for (const citation of envelope.citations) {
			host.recordCitation(citation);
		}
		return { content: [{ type: "text", text: outcome.summary }], details: envelope };
	} catch (error) {
		const failure = toolFailure(tool, toolCallId, toToolError(error), {
			...context,
			durationMs: Date.now() - startedAt,
		});
		return {
			content: [{ type: "text", text: `${failure.error?.code}: ${failure.error?.message}` }],
			details: failure,
			isError: true,
		} as ToolEnvelopeResult;
	}
}

function toToolError(error: unknown): ToolError {
	if (error instanceof TargetRequiredError) {
		return {
			code: "TARGET_UNRESOLVED",
			message: error.message,
			remedies: [
				"Call resolve_target with the device the user named, then ask them to confirm any ambiguous version",
			],
		};
	}
	if (error instanceof WikiTemplateValidationError) {
		return { code: "INVALID_REQUEST", message: error.message };
	}
	if (error instanceof RetrievalError) {
		const suggestions = error.suggestions;
		return {
			code: error.code,
			message: error.message,
			details: error.details,
			remedies: suggestions.length > 0 ? [`Did the user mean one of: ${suggestions.join(", ")}?`] : undefined,
		};
	}
	if (error instanceof Error) {
		return { code: "RETRIEVAL_UNAVAILABLE", message: error.message };
	}
	return { code: "RETRIEVAL_UNAVAILABLE", message: String(error) };
}

/** Clips an excerpt to the contract limit, reporting whether it was clipped. */
export function boundExcerpt(text: string): { excerpt: string; truncated: boolean } {
	const collapsed = text.trim();
	if (collapsed.length <= MAX_EXCERPT_CHARS) {
		return { excerpt: collapsed || "(empty)", truncated: false };
	}
	return { excerpt: `${collapsed.slice(0, MAX_EXCERPT_CHARS - 1)}…`, truncated: true };
}

export interface CitationInput {
	readonly host: PackHost;
	readonly toolCallId: string;
	readonly relativePath: string;
	readonly contentHash: string;
	readonly corpusSourceType: string | null | undefined;
	readonly sourceRevision: string | null | undefined;
	readonly locator: EvidenceLocator;
	readonly excerpt: string;
}

/**
 * Builds a citation from a retrieval hit.
 *
 * Every field the contract requires is filled from the retrieval result rather
 * than from the model, because a citation the model composed is exactly the thing
 * this platform must not accept.
 */
export function buildCitation(input: CitationInput): EvidenceCitation {
	const target = input.host.getTarget();
	if (!target) {
		throw new TargetRequiredError();
	}
	const { excerpt, truncated } = boundExcerpt(input.excerpt);
	return {
		citationId: input.host.newId(),
		knowledgeSpaceId: input.host.knowledgeSpaceId,
		domainPackId: PACK_ID,
		domainPackVersion: PACK_VERSION,
		targetContext: target,
		sourceType: normalizeSourceType(input.corpusSourceType),
		sourceRevision: input.sourceRevision ?? target.sourceRevision,
		relativePath: input.relativePath,
		contentHash: input.contentHash,
		locator: input.locator,
		boundedExcerpt: excerpt,
		excerptTruncated: truncated,
		retrievalToolCallId: input.toolCallId,
		corpusRevision: input.host.corpusRevision,
		createdAt: input.host.now(),
	};
}

/** The text a search hit contributes to a citation excerpt. */
export function hitExcerpt(hit: SearchHit): string {
	return hit.content ?? hit.implementation ?? hit.documentation ?? hit.signature ?? hit.title ?? hit.example ?? "";
}

export function hitLocator(hit: SearchHit): Extract<EvidenceLocator, { kind: "lines" }> | undefined {
	if (typeof hit.start_line === "number" && typeof hit.end_line === "number") {
		return { kind: "lines", startLine: hit.start_line, endLine: Math.max(hit.start_line, hit.end_line) };
	}
	return undefined;
}

/** A compact, model-readable rendering of a hit list. */
export function describeHits(hits: readonly SearchHit[]): string {
	if (hits.length === 0) {
		return "No matching evidence.";
	}
	return hits
		.map((hit, index) => {
			const location = hit.source_path
				? `${hit.source_path}${hit.start_line ? `:${hit.start_line}-${hit.end_line}` : ""}`
				: (hit.directory ?? "(no path)");
			const label = hit.title ?? hit.symbol ?? hit.register ?? hit.example ?? hit.record_type;
			return `${index + 1}. [${normalizeSourceType(hit.source_type ?? hit.matched_source_type)}] ${label} — ${location}`;
		})
		.join("\n");
}
