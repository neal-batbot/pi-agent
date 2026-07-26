import type { RunOutcome, RunUsage, WikiRunEvent } from "@wiki-platform/contracts";
import { isWikiRunEvent, newId, nowIso } from "@wiki-platform/contracts";
import type { WikiDb } from "@wiki-platform/db";
import type { WikiDraft } from "@wiki-platform/worker";

export interface ProposalSummary {
	readonly id: string;
	readonly title: string;
	readonly rationale: string;
	readonly status: string;
	readonly corpusRevision: string;
	readonly createdAt: string;
	readonly pageCount: number;
}

export interface ProposalChange {
	readonly id: string;
	readonly pageId: string;
	readonly kind: "create" | "update" | "delete";
	readonly template: string;
	/** The full draft for create/update; absent for a delete. */
	readonly draft?: WikiDraft;
	readonly previousBody: string | null;
}

export interface SessionRecord {
	readonly id: string;
	readonly title: string;
	readonly corpusRevision: string;
	readonly createdAt: string;
	readonly updatedAt: string;
	readonly deletedAt: string | undefined;
}

export interface MessageRecord {
	readonly id: string;
	readonly role: "user" | "assistant";
	readonly content: string;
	readonly createdAt: string;
	readonly runId: string | undefined;
}

/** Seven-day recovery window before a soft-deleted session is purged. */
export const DELETION_RECOVERY_DAYS = 7;

export interface AttachmentSummary {
	readonly id: string;
	readonly filename: string;
	readonly sizeBytes: number;
	readonly createdAt: string;
}

export interface UserQuota {
	readonly dailyTokenLimit: number;
	readonly dailyCostLimitUsd: number;
	readonly concurrentTurnLimit: number;
}

/**
 * Platform defaults, applied when a user has no `user_quotas` row. Token and
 * cost ceilings match the schema defaults; the concurrent limit is two so a
 * user can ask in a second session while a long first answer finishes.
 */
export const DEFAULT_USER_QUOTA: UserQuota = {
	dailyTokenLimit: 200_000,
	dailyCostLimitUsd: 2,
	concurrentTurnLimit: 2,
};

/**
 * All reads and writes for Knowledge Sessions and runs.
 *
 * Every session-scoped query carries `user_id` in its WHERE clause rather than
 * checking ownership after loading. A row a user may not see is never fetched, so
 * a forgotten check cannot become a leak.
 */
export class PlatformStore {
	constructor(
		private readonly db: WikiDb,
		private readonly knowledgeSpaceId: string,
	) {}

	// -- identity ---------------------------------------------------------------

	/**
	 * Upserts a Barbot-sourced user on first sight.
	 *
	 * Barbot is the source of truth for identity; this table is a local index that
	 * makes foreign keys work. We never mirror emails or display names — a synthetic
	 * placeholder (`barbot:{id}`) satisfies the NOT NULL constraint while making the
	 * origin obvious. A membership in the default Knowledge Space is created at the
	 * same time so the user can read sessions without a separate provisioning step.
	 */
	async ensureUser(barbotUserId: string): Promise<void> {
		const at = nowIso();
		await this.db.transaction(async (tx) => {
			await tx.execute(
				`INSERT INTO users (id, email, display_name, status, created_at) VALUES ($1, $2, 'Barbot User', 'active', $3)
				 ON CONFLICT (id) DO NOTHING`,
				[barbotUserId, `barbot:${barbotUserId}`, at],
			);
			await tx.execute(
				`INSERT INTO memberships (id, knowledge_space_id, user_id, role, created_at) VALUES ($1, $2, $3, 'member', $4)
				 ON CONFLICT (knowledge_space_id, user_id) DO NOTHING`,
				[newId(), this.knowledgeSpaceId, barbotUserId, at],
			);
		});
	}

	// -- sessions ---------------------------------------------------------------

	async createSession(input: {
		userId: string;
		title: string;
		corpusRevision: string;
		packId: string;
		packVersion: string;
	}): Promise<SessionRecord> {
		const id = newId();
		const at = nowIso();
		await this.db.execute(
			`INSERT INTO sessions (id, knowledge_space_id, user_id, title, target_context_json, corpus_revision, domain_pack_id, domain_pack_version, created_at, updated_at)
			 VALUES ($1, $2, $3, $4, NULL, $5, $6, $7, $8, $8)`,
			[
				id,
				this.knowledgeSpaceId,
				input.userId,
				input.title,
				input.corpusRevision,
				input.packId,
				input.packVersion,
				at,
			],
		);
		return {
			id,
			title: input.title,
			corpusRevision: input.corpusRevision,
			createdAt: at,
			updatedAt: at,
			deletedAt: undefined,
		};
	}

	async listSessions(userId: string): Promise<SessionRecord[]> {
		const rows = await this.db.query(
			`SELECT id, title, target_context_json, corpus_revision, created_at, updated_at, deleted_at
			 FROM sessions WHERE user_id = $1 AND knowledge_space_id = $2 AND deleted_at IS NULL
			 ORDER BY updated_at DESC`,
			[userId, this.knowledgeSpaceId],
		);
		return rows.map(toSessionRecord);
	}

	async getSession(userId: string, sessionId: string): Promise<SessionRecord | undefined> {
		const row = await this.db.queryOne(
			`SELECT id, title, target_context_json, corpus_revision, created_at, updated_at, deleted_at
			 FROM sessions WHERE id = $1 AND user_id = $2 AND knowledge_space_id = $3 AND deleted_at IS NULL`,
			[sessionId, userId, this.knowledgeSpaceId],
		);
		return row ? toSessionRecord(row) : undefined;
	}

	async renameSession(userId: string, sessionId: string, title: string): Promise<void> {
		await this.db.execute("UPDATE sessions SET title = $1, updated_at = $2 WHERE id = $3 AND user_id = $4", [
			title,
			nowIso(),
			sessionId,
			userId,
		]);
	}

	/**
	 * Soft delete, with a seven-day recovery window — or immediate destruction when
	 * the user asks for it. Anonymized Maintenance Signals are deliberately not
	 * touched: they carry no conversation content and the Wiki depends on them.
	 */
	async deleteSession(userId: string, sessionId: string, immediate: boolean): Promise<boolean> {
		if (immediate) {
			return this.db.transaction(async (tx) => {
				const owned = await tx.queryOne("SELECT id FROM sessions WHERE id = $1 AND user_id = $2", [
					sessionId,
					userId,
				]);
				if (!owned) {
					return false;
				}
				await tx.execute("DELETE FROM evidence_citations WHERE session_id = $1", [sessionId]);
				await tx.execute("DELETE FROM run_events WHERE run_id IN (SELECT id FROM runs WHERE session_id = $1)", [
					sessionId,
				]);
				await tx.execute(
					"DELETE FROM answer_feedback WHERE run_id IN (SELECT id FROM runs WHERE session_id = $1)",
					[sessionId],
				);
				await tx.execute("UPDATE runs SET user_message_id = NULL WHERE session_id = $1", [sessionId]);
				await tx.execute("DELETE FROM messages WHERE session_id = $1", [sessionId]);
				await tx.execute("DELETE FROM runs WHERE session_id = $1", [sessionId]);
				await tx.execute("DELETE FROM session_attachments WHERE session_id = $1", [sessionId]);
				await tx.execute("DELETE FROM sessions WHERE id = $1", [sessionId]);
				return true;
			});
		}

		const at = nowIso();
		const purgeAfter = new Date(Date.parse(at) + DELETION_RECOVERY_DAYS * 86_400_000).toISOString();
		const changed = await this.db.execute(
			"UPDATE sessions SET deleted_at = $1, purge_after_at = $2, updated_at = $1 WHERE id = $3 AND user_id = $4 AND deleted_at IS NULL",
			[at, purgeAfter, sessionId, userId],
		);
		return changed > 0;
	}

	async restoreSession(userId: string, sessionId: string): Promise<boolean> {
		const changed = await this.db.execute(
			"UPDATE sessions SET deleted_at = NULL, purge_after_at = NULL, updated_at = $1 WHERE id = $2 AND user_id = $3 AND deleted_at IS NOT NULL",
			[nowIso(), sessionId, userId],
		);
		return changed > 0;
	}

	// -- messages and runs ------------------------------------------------------

	async listMessages(sessionId: string): Promise<MessageRecord[]> {
		const rows = await this.db.query(
			"SELECT id, role, content, created_at, run_id FROM messages WHERE session_id = $1 ORDER BY created_at, id",
			[sessionId],
		);
		return rows.map((row) => ({
			id: String(row.id),
			role: row.role === "assistant" ? "assistant" : "user",
			content: String(row.content),
			createdAt: String(row.created_at),
			runId: row.run_id ? String(row.run_id) : undefined,
		}));
	}

	async appendMessage(
		sessionId: string,
		role: "user" | "assistant",
		content: string,
		runId?: string,
	): Promise<string> {
		const id = newId();
		await this.db.execute(
			"INSERT INTO messages (id, session_id, role, content, created_at, run_id) VALUES ($1, $2, $3, $4, $5, $6)",
			[id, sessionId, role, content, nowIso(), runId ?? null],
		);
		await this.db.execute("UPDATE sessions SET updated_at = $1 WHERE id = $2", [nowIso(), sessionId]);
		return id;
	}

	async createRun(input: {
		sessionId: string;
		userMessageId: string;
		corpusRevision: string;
		packVersion: string;
	}): Promise<string> {
		const id = newId();
		await this.db.execute(
			`INSERT INTO runs (id, session_id, user_message_id, status, corpus_revision, domain_pack_version, queued_at)
			 VALUES ($1, $2, $3, 'queued', $4, $5, $6)`,
			[id, input.sessionId, input.userMessageId, input.corpusRevision, input.packVersion, nowIso()],
		);
		return id;
	}

	async markRunStarted(runId: string): Promise<void> {
		await this.db.execute("UPDATE runs SET status = 'running', started_at = $1 WHERE id = $2", [nowIso(), runId]);
	}

	async finishRun(
		runId: string,
		outcome: RunOutcome,
		usage: RunUsage,
		error?: { code: string; message: string },
	): Promise<void> {
		await this.db.execute(
			`UPDATE runs SET status = $1, finished_at = $2, input_tokens = $3, output_tokens = $4, cost_usd = $5,
			 tool_calls = $6, duration_ms = $7, error_code = $8, error_message = $9 WHERE id = $10`,
			[
				outcome,
				nowIso(),
				usage.inputTokens,
				usage.outputTokens,
				usage.costUsd,
				usage.toolCalls,
				usage.durationMs,
				error?.code ?? null,
				error?.message ?? null,
				runId,
			],
		);
	}

	/**
	 * Runs the previous process left mid-flight. Only meaningful at boot: while the
	 * server is up, every queued/running row has a live runtime behind it.
	 */
	async listInterruptedRuns(): Promise<{ id: string; sessionId: string }[]> {
		const rows = await this.db.query("SELECT id, session_id FROM runs WHERE status IN ('queued', 'running')", []);
		return rows.map((row) => ({ id: String(row.id), sessionId: String(row.session_id) }));
	}

	async findRun(
		userId: string,
		runId: string,
	): Promise<{ id: string; sessionId: string; status: string } | undefined> {
		const row = await this.db.queryOne(
			`SELECT r.id, r.session_id, r.status FROM runs r JOIN sessions s ON s.id = r.session_id
			 WHERE r.id = $1 AND s.user_id = $2 AND s.knowledge_space_id = $3`,
			[runId, userId, this.knowledgeSpaceId],
		);
		return row ? { id: String(row.id), sessionId: String(row.session_id), status: String(row.status) } : undefined;
	}

	// -- run events -------------------------------------------------------------

	async appendRunEvent(event: WikiRunEvent): Promise<void> {
		await this.db.execute(
			"INSERT INTO run_events (id, run_id, seq, event_type, payload_json, created_at) VALUES ($1, $2, $3, $4, $5, $6)",
			[newId(), event.runId, event.seq, event.type, JSON.stringify(event), event.at],
		);
	}

	/** The durable log a reconnecting SSE client replays from. */
	async listRunEvents(runId: string, afterSeq = -1): Promise<WikiRunEvent[]> {
		const rows = await this.db.query(
			"SELECT payload_json FROM run_events WHERE run_id = $1 AND seq > $2 ORDER BY seq",
			[runId, afterSeq],
		);
		return rows.map((row) => parseEventPayload(row.payload_json)).filter(isWikiRunEvent);
	}

	/**
	 * Events for a batch of runs in one query. This is the read behind a session
	 * transcript, which previously issued one full-log query per assistant message.
	 */
	async listRunEventsForRuns(runIds: readonly string[]): Promise<Map<string, WikiRunEvent[]>> {
		const byRun = new Map<string, WikiRunEvent[]>();
		if (runIds.length === 0) {
			return byRun;
		}
		const placeholders = runIds.map((_, index) => `$${index + 1}`).join(", ");
		const rows = await this.db.query(
			`SELECT run_id, payload_json FROM run_events WHERE run_id IN (${placeholders}) ORDER BY run_id, seq`,
			[...runIds],
		);
		for (const row of rows) {
			const event = parseEventPayload(row.payload_json);
			if (!isWikiRunEvent(event)) {
				continue;
			}
			const runId = String(row.run_id);
			const list = byRun.get(runId);
			if (list) {
				list.push(event);
			} else {
				byRun.set(runId, [event]);
			}
		}
		return byRun;
	}

	/**
	 * Drops the delta rows of a finished run. Once the assembled answer lives on
	 * its message, the deltas are a second copy that only grows the table; the
	 * tool events stay because the transcript renders the investigation from them.
	 */
	async compactRunEvents(runId: string): Promise<number> {
		return this.db.execute("DELETE FROM run_events WHERE run_id = $1 AND event_type = 'text_delta'", [runId]);
	}

	/** Next free sequence number, so a late error event does not collide. */
	async nextRunEventSeq(runId: string): Promise<number> {
		const row = await this.db.queryOne("SELECT MAX(seq) AS highest FROM run_events WHERE run_id = $1", [runId]);
		const highest = row?.highest;
		return typeof highest === "number" ? highest + 1 : 0;
	}

	// -- quotas -----------------------------------------------------------------

	/**
	 * The user's spending limits. The `user_quotas` row is the override channel for
	 * operators; most users have no row and get the platform defaults.
	 */
	async getUserQuota(userId: string): Promise<UserQuota> {
		const row = await this.db.queryOne(
			"SELECT daily_token_limit, daily_cost_limit_usd, concurrent_turn_limit FROM user_quotas WHERE user_id = $1",
			[userId],
		);
		if (!row) {
			return DEFAULT_USER_QUOTA;
		}
		return {
			dailyTokenLimit: Number(row.daily_token_limit),
			dailyCostLimitUsd: Number(row.daily_cost_limit_usd),
			concurrentTurnLimit: Number(row.concurrent_turn_limit),
		};
	}

	/**
	 * Tokens and cost this user has consumed since `sinceIso`, summed from finished
	 * and in-flight runs. Usage lands on `runs` at finish, so a turn in progress
	 * counts zero until it completes — the quota is a daily budget, not a hard
	 * mid-turn cut-off.
	 */
	async getUserUsageSince(userId: string, sinceIso: string): Promise<{ tokens: number; costUsd: number }> {
		const row = await this.db.queryOne(
			`SELECT COALESCE(SUM(COALESCE(r.input_tokens, 0) + COALESCE(r.output_tokens, 0)), 0) AS tokens,
			        COALESCE(SUM(COALESCE(r.cost_usd, 0)), 0) AS cost
			 FROM runs r JOIN sessions s ON s.id = r.session_id
			 WHERE s.user_id = $1 AND s.knowledge_space_id = $2 AND r.queued_at >= $3`,
			[userId, this.knowledgeSpaceId, sinceIso],
		);
		return { tokens: Number(row?.tokens ?? 0), costUsd: Number(row?.cost ?? 0) };
	}

	// -- attachments --------------------------------------------------------------

	async listAttachments(sessionId: string): Promise<AttachmentSummary[]> {
		const rows = await this.db.query(
			"SELECT id, filename, size_bytes, created_at FROM session_attachments WHERE session_id = $1 ORDER BY created_at, filename",
			[sessionId],
		);
		return rows.map((row) => ({
			id: String(row.id),
			filename: String(row.filename),
			sizeBytes: Number(row.size_bytes),
			createdAt: String(row.created_at),
		}));
	}

	/** Contents for mounting at /uploads when a run starts. */
	async getAttachmentContents(sessionId: string): Promise<{ filename: string; content: string }[]> {
		const rows = await this.db.query(
			"SELECT filename, content FROM session_attachments WHERE session_id = $1 ORDER BY filename",
			[sessionId],
		);
		return rows.map((row) => ({ filename: String(row.filename), content: String(row.content) }));
	}

	/** Uploading the same filename again replaces the previous version. */
	async saveAttachment(sessionId: string, filename: string, content: string): Promise<AttachmentSummary> {
		const id = newId();
		const at = nowIso();
		const sizeBytes = Buffer.byteLength(content, "utf8");
		await this.db.execute(
			`INSERT INTO session_attachments (id, session_id, filename, content, size_bytes, created_at)
			 VALUES ($1, $2, $3, $4, $5, $6)
			 ON CONFLICT (session_id, filename) DO UPDATE SET content = $4, size_bytes = $5, created_at = $6`,
			[id, sessionId, filename, content, sizeBytes, at],
		);
		const row = await this.db.queryOne("SELECT id FROM session_attachments WHERE session_id = $1 AND filename = $2", [
			sessionId,
			filename,
		]);
		return { id: String(row?.id ?? id), filename, sizeBytes, createdAt: at };
	}

	async deleteAttachment(sessionId: string, attachmentId: string): Promise<boolean> {
		const changed = await this.db.execute("DELETE FROM session_attachments WHERE id = $1 AND session_id = $2", [
			attachmentId,
			sessionId,
		]);
		return changed > 0;
	}

	// -- wiki proposals -----------------------------------------------------------

	/**
	 * Files one run's Wiki changes as a proposal awaiting human review.
	 *
	 * Nothing touches the published Wiki here: the drafts are stored verbatim on
	 * `proposed_page_changes` and only an approval turns them into git commits.
	 */
	async createWikiProposal(input: {
		readonly title: string;
		readonly rationale: string;
		readonly packId: string;
		readonly packVersion: string;
		readonly corpusRevision: string;
		readonly baseWikiRevision: string;
		readonly drafts: readonly WikiDraft[];
		readonly deletedPageIds: readonly string[];
		/** Current published body per changed pageId; null means a brand-new page. */
		readonly previousBodies: ReadonlyMap<string, string | null>;
	}): Promise<string> {
		const proposalId = newId();
		const at = nowIso();
		await this.db.transaction(async (tx) => {
			const batchId = newId();
			await tx.execute(
				"INSERT INTO proposal_batches (id, knowledge_space_id, title, created_at) VALUES ($1, $2, $3, $4)",
				[batchId, this.knowledgeSpaceId, input.title, at],
			);
			await tx.execute(
				`INSERT INTO wiki_proposals (id, batch_id, knowledge_space_id, domain_pack_id, domain_pack_version,
				 title, rationale, base_wiki_revision, corpus_revision, status, created_at)
				 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'pending_review', $10)`,
				[
					proposalId,
					batchId,
					this.knowledgeSpaceId,
					input.packId,
					input.packVersion,
					input.title,
					input.rationale,
					input.baseWikiRevision,
					input.corpusRevision,
					at,
				],
			);
			for (const draft of input.drafts) {
				const previous = input.previousBodies.get(draft.pageId) ?? null;
				await tx.execute(
					`INSERT INTO proposed_page_changes (id, proposal_id, page_id, template_id, kind, diff, proposed_content, review_scope_ids_json)
					 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
					[
						newId(),
						proposalId,
						draft.pageId,
						draft.template,
						previous === null ? "create" : "update",
						JSON.stringify({ previous }),
						JSON.stringify(draft),
						JSON.stringify(draft.reviewScopes),
					],
				);
			}
			for (const pageId of input.deletedPageIds) {
				await tx.execute(
					`INSERT INTO proposed_page_changes (id, proposal_id, page_id, template_id, kind, diff, proposed_content, review_scope_ids_json)
					 VALUES ($1, $2, $3, 'none', 'delete', $4, '', '[]')`,
					[newId(), proposalId, pageId, JSON.stringify({ previous: input.previousBodies.get(pageId) ?? null })],
				);
			}
		});
		return proposalId;
	}

	async listProposals(status = "pending_review"): Promise<ProposalSummary[]> {
		const rows = await this.db.query(
			`SELECT p.id, p.title, p.rationale, p.status, p.corpus_revision, p.created_at,
			        (SELECT COUNT(*) FROM proposed_page_changes c WHERE c.proposal_id = p.id) AS page_count
			 FROM wiki_proposals p
			 WHERE p.knowledge_space_id = $1 AND p.status = $2
			 ORDER BY p.created_at DESC`,
			[this.knowledgeSpaceId, status],
		);
		return rows.map(toProposalSummary);
	}

	async getProposal(
		proposalId: string,
	): Promise<{ proposal: ProposalSummary; changes: ProposalChange[] } | undefined> {
		const row = await this.db.queryOne(
			`SELECT p.id, p.title, p.rationale, p.status, p.corpus_revision, p.created_at,
			        (SELECT COUNT(*) FROM proposed_page_changes c WHERE c.proposal_id = p.id) AS page_count
			 FROM wiki_proposals p WHERE p.id = $1 AND p.knowledge_space_id = $2`,
			[proposalId, this.knowledgeSpaceId],
		);
		if (!row) {
			return undefined;
		}
		const changeRows = await this.db.query(
			"SELECT id, page_id, template_id, kind, diff, proposed_content FROM proposed_page_changes WHERE proposal_id = $1 ORDER BY page_id",
			[proposalId],
		);
		return {
			proposal: toProposalSummary(row),
			changes: changeRows.map((change) => ({
				id: String(change.id),
				pageId: String(change.page_id),
				kind: change.kind === "delete" ? "delete" : change.kind === "create" ? "create" : "update",
				template: String(change.template_id),
				draft: change.kind === "delete" ? undefined : (JSON.parse(String(change.proposed_content)) as WikiDraft),
				previousBody: (JSON.parse(String(change.diff)) as { previous: string | null }).previous,
			})),
		};
	}

	async countProposals(status = "pending_review"): Promise<number> {
		const row = await this.db.queryOne(
			"SELECT COUNT(*) AS total FROM wiki_proposals WHERE knowledge_space_id = $1 AND status = $2",
			[this.knowledgeSpaceId, status],
		);
		return Number(row?.total ?? 0);
	}

	/** Atomic status transition; false means another reviewer got there first. */
	async transitionProposal(proposalId: string, from: string, to: string): Promise<boolean> {
		const changed = await this.db.execute(
			"UPDATE wiki_proposals SET status = $1 WHERE id = $2 AND status = $3 AND knowledge_space_id = $4",
			[to, proposalId, from, this.knowledgeSpaceId],
		);
		return changed > 0;
	}

	/** One decision row per page change, the audit trail behind a verdict. */
	async recordReviewDecisions(
		proposalId: string,
		reviewerId: string,
		decision: "accept" | "reject",
		comment: string,
	): Promise<void> {
		const changeRows = await this.db.query(
			"SELECT id, review_scope_ids_json FROM proposed_page_changes WHERE proposal_id = $1",
			[proposalId],
		);
		const at = nowIso();
		await this.db.transaction(async (tx) => {
			for (const change of changeRows) {
				const scopes = JSON.parse(String(change.review_scope_ids_json ?? "[]")) as string[];
				await tx.execute(
					`INSERT INTO review_decisions (id, proposal_id, page_change_id, reviewer_id, review_scope_id, decision, comment, decided_at)
					 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
					[newId(), proposalId, String(change.id), reviewerId, scopes[0] ?? "default", decision, comment, at],
				);
			}
		});
	}

	// -- user settings ----------------------------------------------------------

	async getUserSettings(userId: string): Promise<{ modelId?: string }> {
		const row = await this.db.queryOne("SELECT model_id FROM user_settings WHERE user_id = $1", [userId]);
		return { modelId: row?.model_id ? String(row.model_id) : undefined };
	}

	async saveUserSettings(userId: string, settings: { modelId?: string }): Promise<void> {
		await this.db.execute(
			`INSERT INTO user_settings (user_id, model_id, updated_at) VALUES ($1, $2, $3)
			 ON CONFLICT (user_id) DO UPDATE SET model_id = $2, updated_at = $3`,
			[userId, settings.modelId ?? null, nowIso()],
		);
	}

	// -- feedback ---------------------------------------------------------------

	async recordFeedback(
		userId: string,
		runId: string,
		rating: "helpful" | "not_helpful" | "problem_report",
		comment: string,
	): Promise<void> {
		await this.db.transaction(async (tx) => {
			await tx.execute("DELETE FROM answer_feedback WHERE run_id = $1 AND user_id = $2", [runId, userId]);
			await tx.execute(
				"INSERT INTO answer_feedback (id, run_id, user_id, rating, comment, created_at) VALUES ($1, $2, $3, $4, $5, $6)",
				[newId(), runId, userId, rating, comment, nowIso()],
			);
		});
	}
}

function toProposalSummary(row: Record<string, unknown>): ProposalSummary {
	return {
		id: String(row.id),
		title: String(row.title),
		rationale: String(row.rationale),
		status: String(row.status),
		corpusRevision: String(row.corpus_revision),
		createdAt: String(row.created_at),
		pageCount: Number(row.page_count ?? 0),
	};
}

function parseEventPayload(payload: unknown): unknown {
	try {
		return JSON.parse(String(payload)) as unknown;
	} catch {
		return undefined;
	}
}

function toSessionRecord(row: Record<string, unknown>): SessionRecord {
	return {
		id: String(row.id),
		title: String(row.title ?? ""),
		corpusRevision: String(row.corpus_revision),
		createdAt: String(row.created_at),
		updatedAt: String(row.updated_at),
		deletedAt: row.deleted_at ? String(row.deleted_at) : undefined,
	};
}
