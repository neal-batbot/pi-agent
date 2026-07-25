import type { EvidenceCitation, TargetContext } from "@wiki-platform/contracts";

const TOKEN_KEY = "wiki-platform-token";

export interface SessionSummary {
	readonly id: string;
	readonly title: string;
	readonly targetContext?: TargetContext;
	readonly corpusRevision: string;
	readonly createdAt: string;
	readonly updatedAt: string;
}

export interface StoredMessage {
	readonly id: string;
	readonly role: "user" | "assistant";
	readonly content: string;
	readonly createdAt: string;
	readonly runId?: string;
}

export interface WikiSearchHit {
	readonly pageId: string;
	readonly title: string;
	readonly headingPath: string;
	readonly snippet: string;
}

export interface WikiPageView {
	readonly pageId: string;
	readonly frontmatter: { title: string; sources: string[]; corpusRevision: string; updatedAt: string };
	readonly body: string;
}

export interface HealthView {
	readonly corpusRevision: string;
	readonly domainPack: { id: string; version: string };
	readonly wiki: { revision?: string; sections: number };
	readonly runtime: { runningAgents: number; capacity: number };
}

export class ApiError extends Error {
	readonly status: number;
	readonly code: string;

	constructor(status: number, code: string, message: string) {
		super(message);
		this.name = "ApiError";
		this.status = status;
		this.code = code;
	}
}

/**
 * The browser's only channel to the platform.
 *
 * The access token lives in `localStorage` and is attached per request. It is
 * emphatically *not* a model provider key — the browser never sees one, because
 * the Model Gateway holds the only copy server-side. That is the difference
 * between this client and the Pi web UI it borrows its rendering from.
 */
export class PlatformApi {
	private token: string;

	constructor(private readonly baseUrl = "") {
		this.token = localStorage.getItem(TOKEN_KEY) ?? "";
	}

	get hasToken(): boolean {
		return this.token.length > 0;
	}

	setToken(token: string): void {
		this.token = token.trim();
		localStorage.setItem(TOKEN_KEY, this.token);
	}

	clearToken(): void {
		this.token = "";
		localStorage.removeItem(TOKEN_KEY);
	}

	/** Token as a query parameter, for `EventSource`, which cannot set headers. */
	eventsUrl(runId: string, lastEventId?: number): string {
		const url = new URL(`${this.baseUrl}/api/runs/${runId}/events`, window.location.origin);
		url.searchParams.set("token", this.token);
		if (lastEventId !== undefined && lastEventId >= 0) {
			url.searchParams.set("lastEventId", String(lastEventId));
		}
		return url.toString();
	}

	health(): Promise<HealthView> {
		return this.request<HealthView>("GET", "/api/health");
	}

	listSessions(): Promise<{ sessions: SessionSummary[] }> {
		return this.request("GET", "/api/sessions");
	}

	createSession(title?: string): Promise<{ session: SessionSummary }> {
		return this.request("POST", "/api/sessions", title ? { title } : {});
	}

	getSession(sessionId: string): Promise<{ session: SessionSummary; messages: StoredMessage[] }> {
		return this.request("GET", `/api/sessions/${sessionId}`);
	}

	deleteSession(sessionId: string, immediate = false): Promise<{ deleted: boolean }> {
		return this.request("DELETE", `/api/sessions/${sessionId}${immediate ? "?immediate=true" : ""}`);
	}

	sendMessage(sessionId: string, content: string): Promise<{ runId: string; userMessageId: string }> {
		return this.request("POST", `/api/sessions/${sessionId}/messages`, { content });
	}

	abortRun(runId: string): Promise<{ aborted: boolean }> {
		return this.request("POST", `/api/runs/${runId}/abort`, {});
	}

	runCitations(runId: string): Promise<{ citations: EvidenceCitation[] }> {
		return this.request("GET", `/api/runs/${runId}/citations`);
	}

	sendFeedback(
		runId: string,
		rating: "helpful" | "not_helpful" | "problem_report",
		comment = "",
	): Promise<{ recorded: boolean }> {
		return this.request("POST", `/api/runs/${runId}/feedback`, { rating, comment });
	}

	citationExcerpt(
		citationId: string,
		context = 20,
	): Promise<{
		citation: EvidenceCitation;
		excerpt: { text: string; start_line: number; end_line: number; matchesStoredHash: boolean };
	}> {
		return this.request("GET", `/api/citations/${citationId}/excerpt?context=${context}`);
	}

	wikiIndex(): Promise<{ revision: { commit: string }; pageIds: string[] }> {
		return this.request("GET", "/api/wiki");
	}

	wikiSearch(query: string, limit = 10): Promise<{ hits: WikiSearchHit[] }> {
		return this.request("GET", `/api/wiki/search?q=${encodeURIComponent(query)}&limit=${limit}`);
	}

	wikiPage(pageId: string): Promise<{ page: WikiPageView }> {
		return this.request("GET", `/api/wiki/pages/${pageId}`);
	}

	private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
		const response = await fetch(`${this.baseUrl}${path}`, {
			method,
			headers: {
				"x-wiki-token": this.token,
				...(body === undefined ? {} : { "content-type": "application/json" }),
			},
			body: body === undefined ? undefined : JSON.stringify(body),
		});

		if (!response.ok) {
			const payload = await response.json().catch(() => undefined);
			const error = (payload as { error?: { code?: string; message?: string } } | undefined)?.error;
			throw new ApiError(
				response.status,
				error?.code ?? "UNKNOWN",
				error?.message ?? `Request to ${path} failed with ${response.status}`,
			);
		}

		return (await response.json()) as T;
	}
}
