import type { ToolErrorCode } from "@wiki-platform/contracts";

/** Envelope every Retrieval Service operation returns. */
export interface RetrievalEnvelope<TData> {
	readonly ok: boolean;
	readonly schema_version: string;
	readonly corpus_revision?: string;
	readonly operation: string;
	readonly data?: TData;
	readonly error?: { readonly code: string; readonly message: string; readonly details?: Record<string, unknown> };
}

export interface ResolvedModelMatch {
	readonly full_model: string;
	readonly base_model: string;
	readonly family: string;
	readonly package_code: string;
	readonly package: string;
	readonly pins: number;
	readonly grade: string;
	readonly evidence_path: string;
	readonly evidence_line: number;
}

export interface ResolveResult {
	readonly input: string;
	readonly normalized: string;
	readonly match_kind: "full_model" | "base_model" | "family";
	readonly match: ResolvedModelMatch;
}

export interface FacetsResult {
	readonly model: string;
	readonly family: string;
	readonly match_kind: string;
	readonly revisions: readonly string[];
	readonly sdk_versions: readonly string[];
	readonly source_types: readonly string[];
	readonly peripherals: readonly string[];
	readonly models: readonly string[];
}

export interface SourceRecord {
	readonly path: string;
	readonly family: string | null;
	readonly models: readonly string[];
	readonly source_type: string;
	readonly revision: string | null;
	readonly sdk_version: string | null;
	readonly peripheral: string | null;
	readonly size_bytes: number;
	readonly sha256: string;
}

export interface SourcesResult {
	readonly model: string;
	readonly family: string;
	readonly sources: readonly SourceRecord[];
	readonly truncated: boolean;
}

/**
 * A search hit. The corpus emits several record shapes (section, register, symbol,
 * example) that share a locator but not much else, so the shared fields are typed
 * and the rest stays open.
 */
export interface SearchHit {
	readonly record_type: string;
	readonly matched_source_type: string;
	readonly source_path?: string;
	readonly source_type?: string;
	readonly revision?: string | null;
	readonly sdk_version?: string | null;
	readonly family?: string | null;
	readonly models?: readonly string[];
	readonly start_line?: number;
	readonly end_line?: number;
	readonly title?: string;
	readonly heading_path?: readonly string[];
	readonly content?: string;
	readonly symbol?: string;
	readonly signature?: string | null;
	readonly documentation?: string | null;
	readonly implementation?: string | null;
	readonly register?: string;
	readonly example?: string;
	readonly directory?: string;
	readonly truncated?: boolean;
	readonly continue_with?: { readonly path: string; readonly start_line: number; readonly end_line: number } | null;
}

export interface SearchResult {
	readonly model: string;
	readonly family: string;
	readonly searched_source_types: readonly string[];
	readonly results: readonly SearchHit[];
	readonly truncated: boolean;
}

export interface ReadResult {
	readonly path: string;
	readonly revision: string | null;
	readonly start_line: number;
	readonly end_line: number;
	readonly content_sha256: string;
	readonly text: string;
}

export interface DependencyContextResult {
	readonly model: string;
	readonly family: string;
	readonly symbol: string;
	readonly definitions: readonly SearchHit[];
	readonly references: readonly SearchHit[];
	readonly examples: readonly SearchHit[];
	readonly truncated: boolean;
}

export interface HealthResult {
	readonly corpus_root: string;
	readonly projection_id: string;
}

/** A failure that already carries a platform tool error code. */
export class RetrievalError extends Error {
	readonly code: ToolErrorCode;
	readonly status: number;
	readonly details?: Record<string, unknown>;

	constructor(code: ToolErrorCode, message: string, status: number, details?: Record<string, unknown>) {
		super(message);
		this.name = "RetrievalError";
		this.code = code;
		this.status = status;
		this.details = details;
	}

	/** Model suggestions the service parsed out of a `MODEL_NOT_FOUND` response. */
	get suggestions(): readonly string[] {
		const raw = this.details?.suggestions;
		return Array.isArray(raw) ? raw.filter((item): item is string => typeof item === "string") : [];
	}
}
