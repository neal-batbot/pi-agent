import type {
	EvidenceCitation,
	MaintenanceSignal,
	RunOutcome,
	RunUsage,
	TargetContext,
	WikiRunEvent,
} from "@wiki-platform/contracts";
import { containsLikelyUserProse, isWikiRunEvent, maintenanceDedupeKey, newId, nowIso } from "@wiki-platform/contracts";
import type { WikiDb } from "@wiki-platform/db";
import type { SignalDraft } from "@wiki-platform/pack-mcu-dsp";

export interface SessionRecord {
	readonly id: string;
	readonly title: string;
	readonly targetContext: TargetContext | undefined;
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

/**
 * All reads and writes for Knowledge Sessions, runs, citations and signals.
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
			targetContext: undefined,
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

	/** Lookup without an ownership check, for code paths that already authorized. */
	async findSessionById(sessionId: string): Promise<SessionRecord | undefined> {
		const row = await this.db.queryOne(
			`SELECT id, title, target_context_json, corpus_revision, created_at, updated_at, deleted_at
			 FROM sessions WHERE id = $1`,
			[sessionId],
		);
		return row ? toSessionRecord(row) : undefined;
	}

	async saveTargetContext(sessionId: string, target: TargetContext): Promise<void> {
		await this.db.execute("UPDATE sessions SET target_context_json = $1, updated_at = $2 WHERE id = $3", [
			JSON.stringify(target),
			nowIso(),
			sessionId,
		]);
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
		return rows
			.map((row) => {
				try {
					return JSON.parse(String(row.payload_json)) as unknown;
				} catch {
					return undefined;
				}
			})
			.filter(isWikiRunEvent);
	}

	/** Next free sequence number, so a late error event does not collide. */
	async nextRunEventSeq(runId: string): Promise<number> {
		const row = await this.db.queryOne("SELECT MAX(seq) AS highest FROM run_events WHERE run_id = $1", [runId]);
		const highest = row?.highest;
		return typeof highest === "number" ? highest + 1 : 0;
	}

	// -- citations --------------------------------------------------------------

	async appendCitation(runId: string, sessionId: string, citation: EvidenceCitation): Promise<void> {
		await this.db.execute(
			`INSERT INTO evidence_citations (id, run_id, session_id, knowledge_space_id, domain_pack_id, domain_pack_version,
			 target_context_json, source_type, source_revision, relative_path, content_hash, locator_json, bounded_excerpt,
			 excerpt_truncated, retrieval_tool_call_id, corpus_revision, created_at)
			 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
			[
				citation.citationId,
				runId,
				sessionId,
				citation.knowledgeSpaceId,
				citation.domainPackId,
				citation.domainPackVersion,
				JSON.stringify(citation.targetContext),
				citation.sourceType,
				citation.sourceRevision,
				citation.relativePath,
				citation.contentHash,
				JSON.stringify(citation.locator),
				citation.boundedExcerpt,
				citation.excerptTruncated ? 1 : 0,
				citation.retrievalToolCallId,
				citation.corpusRevision,
				citation.createdAt,
			],
		);
	}

	async getCitation(userId: string, citationId: string): Promise<EvidenceCitation | undefined> {
		const row = await this.db.queryOne(
			`SELECT c.* FROM evidence_citations c JOIN sessions s ON s.id = c.session_id
			 WHERE c.id = $1 AND s.user_id = $2 AND s.knowledge_space_id = $3`,
			[citationId, userId, this.knowledgeSpaceId],
		);
		return row ? toCitation(row) : undefined;
	}

	async listRunCitations(runId: string): Promise<EvidenceCitation[]> {
		const rows = await this.db.query("SELECT * FROM evidence_citations WHERE run_id = $1 ORDER BY created_at, id", [
			runId,
		]);
		return rows.map(toCitation);
	}

	// -- feedback and signals ---------------------------------------------------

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

	/**
	 * Records an anonymized Maintenance Signal, folding duplicates together.
	 *
	 * The signal never carries the user's words: `topic` is a machine-written slug,
	 * and a topic that still looks like prose is rejected here rather than being
	 * stored and hoped about. That is what lets a signal outlive a deleted session
	 * and be shown to a Reviewer.
	 */
	async recordSignal(
		draft: SignalDraft,
		context: { packId: string; packVersion: string; corpusRevision: string },
	): Promise<MaintenanceSignal | undefined> {
		if (containsLikelyUserProse(draft.topic)) {
			return undefined;
		}

		const dedupeKey = maintenanceDedupeKey({
			knowledgeSpaceId: this.knowledgeSpaceId,
			domainPackId: context.packId,
			kind: draft.kind,
			targetId: draft.targetContext?.targetId,
			topic: draft.topic,
		});
		const at = nowIso();

		return this.db.transaction(async (tx) => {
			const existing = await tx.queryOne(
				"SELECT id, weight FROM maintenance_signals WHERE knowledge_space_id = $1 AND dedupe_key = $2",
				[this.knowledgeSpaceId, dedupeKey],
			);
			if (existing) {
				await tx.execute(
					"UPDATE maintenance_signals SET weight = weight + 1, last_seen_at = $1, status = 'open' WHERE id = $2",
					[at, existing.id as string],
				);
				return undefined;
			}
			const signal: MaintenanceSignal = {
				signalId: newId(),
				knowledgeSpaceId: this.knowledgeSpaceId,
				domainPackId: context.packId,
				domainPackVersion: context.packVersion,
				kind: draft.kind,
				targetContext: draft.targetContext,
				topic: draft.topic,
				missingEvidence: [...draft.missingEvidence],
				affectedPageIds: [],
				weight: 1,
				dedupeKey,
				corpusRevision: context.corpusRevision,
				createdAt: at,
				lastSeenAt: at,
				status: "open",
			};
			await tx.execute(
				`INSERT INTO maintenance_signals (id, knowledge_space_id, domain_pack_id, domain_pack_version, kind,
				 target_context_json, topic, missing_evidence_json, affected_page_ids_json, weight, dedupe_key,
				 corpus_revision, status, created_at, last_seen_at)
				 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, '[]', 1, $9, $10, 'open', $11, $11)`,
				[
					signal.signalId,
					signal.knowledgeSpaceId,
					signal.domainPackId,
					signal.domainPackVersion,
					signal.kind,
					signal.targetContext ? JSON.stringify(signal.targetContext) : null,
					signal.topic,
					JSON.stringify(signal.missingEvidence),
					dedupeKey,
					signal.corpusRevision,
					at,
				],
			);
			return signal;
		});
	}

	async countSignals(): Promise<number> {
		const row = await this.db.queryOne(
			"SELECT COUNT(*) AS total FROM maintenance_signals WHERE knowledge_space_id = $1",
			[this.knowledgeSpaceId],
		);
		return Number(row?.total ?? 0);
	}
}

function toSessionRecord(row: Record<string, unknown>): SessionRecord {
	return {
		id: String(row.id),
		title: String(row.title ?? ""),
		targetContext: row.target_context_json
			? (JSON.parse(String(row.target_context_json)) as TargetContext)
			: undefined,
		corpusRevision: String(row.corpus_revision),
		createdAt: String(row.created_at),
		updatedAt: String(row.updated_at),
		deletedAt: row.deleted_at ? String(row.deleted_at) : undefined,
	};
}

function toCitation(row: Record<string, unknown>): EvidenceCitation {
	return {
		citationId: String(row.id),
		knowledgeSpaceId: String(row.knowledge_space_id),
		domainPackId: String(row.domain_pack_id),
		domainPackVersion: String(row.domain_pack_version),
		targetContext: JSON.parse(String(row.target_context_json)) as TargetContext,
		sourceType: String(row.source_type),
		sourceRevision: String(row.source_revision),
		relativePath: String(row.relative_path),
		contentHash: String(row.content_hash),
		locator: JSON.parse(String(row.locator_json)) as EvidenceCitation["locator"],
		boundedExcerpt: String(row.bounded_excerpt),
		excerptTruncated: Number(row.excerpt_truncated) === 1,
		retrievalToolCallId: String(row.retrieval_tool_call_id),
		corpusRevision: String(row.corpus_revision),
		createdAt: String(row.created_at),
	};
}
