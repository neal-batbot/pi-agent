import type { WikiRunEvent } from "@wiki-platform/contracts";

export type ToolRunEvent = Extract<WikiRunEvent, { type: "tool_start" | "tool_end" }>;

export interface SessionSummary {
	readonly id: string;
	readonly title: string;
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
	readonly toolEvents?: readonly ToolRunEvent[];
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

export interface AttachmentSummary {
	readonly id: string;
	readonly filename: string;
	readonly sizeBytes: number;
	readonly createdAt: string;
}

export interface ProposalSummary {
	readonly id: string;
	readonly title: string;
	readonly rationale: string;
	readonly status: string;
	readonly corpusRevision: string;
	readonly createdAt: string;
	readonly pageCount: number;
}

export interface ProposalChangeView {
	readonly id: string;
	readonly pageId: string;
	readonly kind: "create" | "update" | "delete";
	readonly template: string;
	readonly draft?: { title: string; template: string; sources: string[]; body: string };
	readonly previousBody: string | null;
}

export interface CorpusExcerpt {
	readonly path: string;
	readonly totalLines: number;
	readonly startLine: number;
	readonly citedFrom: number | null;
	readonly citedTo: number | null;
	readonly lines: string[];
}

export interface SettingsView {
	readonly account: { userId: string; authMode: "anonymous" | "barbot" };
	readonly models: {
		readonly available: readonly { id: string; label: string }[];
		readonly selected: string;
		readonly defaultId: string;
	};
	readonly quota: { dailyTokenLimit: number; dailyCostLimitUsd: number; concurrentTurnLimit: number };
	readonly usageToday: { tokens: number; costUsd: number };
}

export interface HealthView {
	readonly corpusRevision: string;
	readonly domainPack: { id: string; version: string };
	readonly wiki: { revision?: string; sections: number; pendingProposals?: number };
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
 * The browser never sees a model provider key: the Model Gateway holds the only
 * copy server-side.
 */
export class PlatformApi {
	constructor(private readonly baseUrl = "") {}

	eventsUrl(runId: string, lastEventId?: number): string {
		const url = new URL(`${this.baseUrl}/api/runs/${runId}/events`, window.location.origin);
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

	renameSession(sessionId: string, title: string): Promise<{ session: SessionSummary }> {
		return this.request("PATCH", `/api/sessions/${sessionId}`, { title });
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

	sendFeedback(
		runId: string,
		rating: "helpful" | "not_helpful" | "problem_report",
		comment = "",
	): Promise<{ recorded: boolean }> {
		return this.request(
			"POST",
			`/api/runs/${runId}/feedback`,
			comment.trim().length > 0 ? { rating, comment } : { rating },
		);
	}

	listAttachments(sessionId: string): Promise<{ attachments: AttachmentSummary[] }> {
		return this.request("GET", `/api/sessions/${sessionId}/attachments`);
	}

	uploadAttachment(sessionId: string, filename: string, content: string): Promise<{ attachment: AttachmentSummary }> {
		return this.request("POST", `/api/sessions/${sessionId}/attachments`, { filename, content });
	}

	deleteAttachment(sessionId: string, attachmentId: string): Promise<{ deleted: boolean }> {
		return this.request("DELETE", `/api/sessions/${sessionId}/attachments/${attachmentId}`);
	}

	listProposals(): Promise<{ proposals: ProposalSummary[] }> {
		return this.request("GET", "/api/proposals");
	}

	getProposal(proposalId: string): Promise<{ proposal: ProposalSummary; changes: ProposalChangeView[] }> {
		return this.request("GET", `/api/proposals/${proposalId}`);
	}

	approveProposal(proposalId: string): Promise<{ published: boolean; committedPageIds: string[] }> {
		return this.request("POST", `/api/proposals/${proposalId}/approve`, {});
	}

	rejectProposal(proposalId: string, comment = ""): Promise<{ rejected: boolean }> {
		return this.request("POST", `/api/proposals/${proposalId}/reject`, comment ? { comment } : {});
	}

	corpusFile(filePath: string, from?: number, to?: number): Promise<CorpusExcerpt> {
		const url = new URLSearchParams({ path: filePath });
		if (from !== undefined) {
			url.set("from", String(from));
		}
		if (to !== undefined) {
			url.set("to", String(to));
		}
		return this.request("GET", `/api/corpus/file?${url.toString()}`);
	}

	getSettings(): Promise<SettingsView> {
		return this.request<SettingsView>("GET", "/api/settings");
	}

	saveSettings(modelId: string): Promise<SettingsView> {
		return this.request<SettingsView>("PUT", "/api/settings", { modelId });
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
			headers: body === undefined ? undefined : { "content-type": "application/json" },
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
