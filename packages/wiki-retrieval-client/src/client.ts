import { isToolErrorCode, type ToolErrorCode } from "@wiki-platform/contracts";
import {
	type DependencyContextResult,
	type FacetsResult,
	type HealthResult,
	type ReadResult,
	type ResolveResult,
	type RetrievalEnvelope,
	RetrievalError,
	type SearchResult,
	type SourcesResult,
} from "./types.js";

export interface RetrievalClientOptions {
	readonly baseUrl: string;
	readonly token: string;
	/** Corpus revision the Knowledge Session is pinned to. Sent on every call. */
	readonly pinnedCorpusRevision?: string;
	readonly timeoutMs?: number;
	/** Injection point for tests. Defaults to global `fetch`. */
	readonly fetchImpl?: typeof fetch;
}

const DEFAULT_TIMEOUT_MS = 10_000;

/**
 * Typed access to the Retrieval Service.
 *
 * The client is deliberately dumb: it adds no ranking, no caching and no retry
 * policy. Anything clever belongs on the service side, where there is exactly one
 * implementation of it. What the client does own is the boundary translation —
 * envelope unwrapping and error-code mapping — so no caller ever inspects a
 * Python error string or an HTTP status.
 */
export class RetrievalClient {
	private readonly baseUrl: string;
	private readonly token: string;
	private readonly pinnedCorpusRevision?: string;
	private readonly timeoutMs: number;
	private readonly fetchImpl: typeof fetch;

	constructor(options: RetrievalClientOptions) {
		this.baseUrl = options.baseUrl.replace(/\/+$/, "");
		this.token = options.token;
		this.pinnedCorpusRevision = options.pinnedCorpusRevision;
		this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
		this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
	}

	/** A client pinned to a specific corpus revision, for one Knowledge Session. */
	pinnedTo(corpusRevision: string): RetrievalClient {
		return new RetrievalClient({
			baseUrl: this.baseUrl,
			token: this.token,
			pinnedCorpusRevision: corpusRevision,
			timeoutMs: this.timeoutMs,
			fetchImpl: this.fetchImpl,
		});
	}

	async health(): Promise<{ corpusRevision: string; result: HealthResult }> {
		const response = await this.send("GET", "/healthz");
		const envelope = (await this.decode(response, "healthz")) as RetrievalEnvelope<HealthResult>;
		return { corpusRevision: envelope.corpus_revision ?? "", result: envelope.data as HealthResult };
	}

	resolve(request: { model: string }): Promise<ResolveResult> {
		return this.post("/v1/resolve", request);
	}

	facets(request: { model: string }): Promise<FacetsResult> {
		return this.post("/v1/facets", request);
	}

	sources(request: {
		model: string;
		sourceType?: string;
		revision?: string;
		sdkVersion?: string;
	}): Promise<SourcesResult> {
		return this.post("/v1/sources", {
			model: request.model,
			source_type: request.sourceType,
			revision: request.revision,
			sdk_version: request.sdkVersion,
		});
	}

	search(request: {
		model: string;
		query: string;
		sourceTypes?: readonly string[];
		topic?: string;
		package?: string;
		revision?: string;
		sdkVersion?: string;
		limit?: number;
	}): Promise<SearchResult> {
		return this.post("/v1/search", {
			model: request.model,
			query: request.query,
			source_types: request.sourceTypes ? [...request.sourceTypes] : undefined,
			topic: request.topic,
			package: request.package,
			revision: request.revision,
			sdk_version: request.sdkVersion,
			limit: request.limit,
		});
	}

	read(request: { path: string; startLine: number; endLine: number; revision?: string }): Promise<ReadResult> {
		return this.post("/v1/read", {
			path: request.path,
			start_line: request.startLine,
			end_line: request.endLine,
			revision: request.revision,
		});
	}

	dependencyContext(request: {
		model: string;
		symbol: string;
		sdkVersion?: string;
		limit?: number;
	}): Promise<DependencyContextResult> {
		return this.post("/v1/dependency-context", {
			model: request.model,
			symbol: request.symbol,
			sdk_version: request.sdkVersion,
			limit: request.limit,
		});
	}

	private async post<TResult>(path: string, body: Record<string, unknown>): Promise<TResult> {
		const payload: Record<string, unknown> = {};
		for (const [key, value] of Object.entries(body)) {
			if (value !== undefined) {
				payload[key] = value;
			}
		}
		if (this.pinnedCorpusRevision) {
			payload.expected_corpus_revision = this.pinnedCorpusRevision;
		}
		const response = await this.send("POST", path, payload);
		const envelope = (await this.decode(response, path)) as RetrievalEnvelope<TResult>;
		if (envelope.data === undefined) {
			throw new RetrievalError(
				"RETRIEVAL_UNAVAILABLE",
				`Retrieval Service returned no data for ${path}`,
				response.status,
			);
		}
		return envelope.data;
	}

	private async send(method: "GET" | "POST", path: string, body?: Record<string, unknown>): Promise<Response> {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), this.timeoutMs);
		try {
			return await this.fetchImpl(`${this.baseUrl}${path}`, {
				method,
				headers: {
					authorization: `Bearer ${this.token}`,
					...(body ? { "content-type": "application/json" } : {}),
				},
				body: body ? JSON.stringify(body) : undefined,
				signal: controller.signal,
			});
		} catch (error) {
			const reason =
				error instanceof Error && error.name === "AbortError"
					? `timed out after ${this.timeoutMs}ms`
					: String(error);
			throw new RetrievalError("RETRIEVAL_UNAVAILABLE", `Retrieval Service request to ${path} failed: ${reason}`, 0);
		} finally {
			clearTimeout(timer);
		}
	}

	private async decode(response: Response, path: string): Promise<RetrievalEnvelope<unknown>> {
		let envelope: RetrievalEnvelope<unknown>;
		try {
			envelope = (await response.json()) as RetrievalEnvelope<unknown>;
		} catch {
			throw new RetrievalError(
				"RETRIEVAL_UNAVAILABLE",
				`Retrieval Service returned a non-JSON response for ${path}`,
				response.status,
			);
		}

		if (envelope.ok && response.ok) {
			return envelope;
		}

		const code: ToolErrorCode = isToolErrorCode(envelope.error?.code) ? envelope.error.code : "RETRIEVAL_UNAVAILABLE";
		throw new RetrievalError(
			code,
			envelope.error?.message ?? `Retrieval Service failed with status ${response.status}`,
			response.status,
			envelope.error?.details,
		);
	}
}
