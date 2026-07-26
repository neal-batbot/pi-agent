-- LLM Wiki Platform — initial schema.
--
-- Written to run unchanged on both SQLite (Phase 1) and PostgreSQL (Phase 2):
--   * no SERIAL / AUTOINCREMENT — identifiers are UUIDv7 text generated in Node
--   * no dialect-specific types — TEXT for strings, timestamps (ISO-8601 UTC) and
--     JSON payloads; INTEGER for counters and 0/1 booleans; DOUBLE PRECISION for cost
--   * no WITHOUT ROWID, no partial-index syntax, no ON CONFLICT clauses
--   * parameters are written $1..$n everywhere; the SQLite driver rewrites them
--
-- Phase 1 only writes the session/run/evidence/feedback/signal tables, but the whole
-- schema is created now so that adding multi-user features later is a code change
-- rather than a migration that has to rewrite live tables.

CREATE TABLE organizations (
	id          TEXT PRIMARY KEY,
	name        TEXT NOT NULL,
	created_at  TEXT NOT NULL
);

CREATE TABLE users (
	id            TEXT PRIMARY KEY,
	email         TEXT NOT NULL UNIQUE,
	display_name  TEXT NOT NULL,
	-- Invite-only: a user exists before they have ever authenticated.
	invited_by    TEXT REFERENCES users (id),
	status        TEXT NOT NULL CHECK (status IN ('invited', 'active', 'suspended')),
	created_at    TEXT NOT NULL,
	last_seen_at  TEXT
);

CREATE TABLE knowledge_spaces (
	id               TEXT PRIMARY KEY,
	organization_id  TEXT NOT NULL REFERENCES organizations (id),
	name             TEXT NOT NULL,
	description      TEXT NOT NULL DEFAULT '',
	created_at       TEXT NOT NULL
);

CREATE INDEX knowledge_spaces_org_idx ON knowledge_spaces (organization_id);

-- Exactly one activation per space is current; superseded rows are kept for audit.
CREATE TABLE domain_pack_activations (
	id                  TEXT PRIMARY KEY,
	knowledge_space_id  TEXT NOT NULL REFERENCES knowledge_spaces (id),
	pack_id             TEXT NOT NULL,
	pack_version        TEXT NOT NULL,
	manifest_json       TEXT NOT NULL,
	corpus_revision     TEXT NOT NULL,
	activated_at        TEXT NOT NULL,
	activated_by        TEXT REFERENCES users (id),
	superseded_at       TEXT
);

CREATE INDEX domain_pack_activations_space_idx ON domain_pack_activations (knowledge_space_id, superseded_at);

CREATE TABLE memberships (
	id                  TEXT PRIMARY KEY,
	knowledge_space_id  TEXT NOT NULL REFERENCES knowledge_spaces (id),
	user_id             TEXT NOT NULL REFERENCES users (id),
	role                TEXT NOT NULL CHECK (role IN ('owner', 'administrator', 'reviewer', 'member')),
	created_at          TEXT NOT NULL,
	UNIQUE (knowledge_space_id, user_id)
);

-- A Reviewer's authority is scoped; the space owner holds every scope implicitly.
CREATE TABLE review_scope_grants (
	id             TEXT PRIMARY KEY,
	membership_id  TEXT NOT NULL REFERENCES memberships (id),
	review_scope_id TEXT NOT NULL,
	granted_at     TEXT NOT NULL,
	granted_by     TEXT REFERENCES users (id),
	revoked_at     TEXT,
	UNIQUE (membership_id, review_scope_id)
);

CREATE TABLE source_revisions (
	id                  TEXT PRIMARY KEY,
	knowledge_space_id  TEXT NOT NULL REFERENCES knowledge_spaces (id),
	source_type         TEXT NOT NULL,
	relative_path       TEXT NOT NULL,
	revision            TEXT NOT NULL,
	content_hash        TEXT NOT NULL,
	size_bytes          INTEGER NOT NULL,
	registered_at       TEXT NOT NULL,
	retired_at          TEXT
);

CREATE INDEX source_revisions_space_path_idx ON source_revisions (knowledge_space_id, relative_path);

CREATE TABLE corpus_revisions (
	id                  TEXT PRIMARY KEY,
	knowledge_space_id  TEXT NOT NULL REFERENCES knowledge_spaces (id),
	corpus_revision     TEXT NOT NULL,
	projection_id       TEXT NOT NULL,
	built_at            TEXT NOT NULL,
	UNIQUE (knowledge_space_id, corpus_revision)
);

CREATE TABLE wiki_revisions (
	id                  TEXT PRIMARY KEY,
	knowledge_space_id  TEXT NOT NULL REFERENCES knowledge_spaces (id),
	git_commit          TEXT NOT NULL,
	corpus_revision     TEXT NOT NULL,
	published_at        TEXT NOT NULL,
	published_by        TEXT REFERENCES users (id),
	proposal_batch_id   TEXT,
	summary             TEXT NOT NULL DEFAULT ''
);

CREATE INDEX wiki_revisions_space_idx ON wiki_revisions (knowledge_space_id, published_at);

-- ---------------------------------------------------------------------------
-- Knowledge Sessions
-- ---------------------------------------------------------------------------

CREATE TABLE sessions (
	id                    TEXT PRIMARY KEY,
	knowledge_space_id    TEXT NOT NULL REFERENCES knowledge_spaces (id),
	user_id               TEXT NOT NULL REFERENCES users (id),
	title                 TEXT NOT NULL DEFAULT '',
	-- Confirmed Target Context as JSON, or NULL until the user confirms one.
	target_context_json   TEXT,
	corpus_revision       TEXT NOT NULL,
	domain_pack_id        TEXT NOT NULL,
	domain_pack_version   TEXT NOT NULL,
	created_at            TEXT NOT NULL,
	updated_at            TEXT NOT NULL,
	-- Soft delete opens a seven-day recovery window; purge_after_at is when the
	-- content is destroyed for good. Anonymized signals outlive both.
	deleted_at            TEXT,
	purge_after_at        TEXT
);

CREATE INDEX sessions_owner_idx ON sessions (user_id, deleted_at, updated_at);
CREATE INDEX sessions_space_idx ON sessions (knowledge_space_id, deleted_at);

CREATE TABLE messages (
	id          TEXT PRIMARY KEY,
	session_id  TEXT NOT NULL REFERENCES sessions (id),
	role        TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
	content     TEXT NOT NULL,
	created_at  TEXT NOT NULL,
	run_id      TEXT
);

CREATE INDEX messages_session_idx ON messages (session_id, created_at);

CREATE TABLE runs (
	id                TEXT PRIMARY KEY,
	session_id        TEXT NOT NULL REFERENCES sessions (id),
	user_message_id   TEXT REFERENCES messages (id),
	status            TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'unresolved', 'aborted', 'error', 'budget_exceeded')),
	corpus_revision   TEXT NOT NULL,
	domain_pack_version TEXT NOT NULL,
	queued_at         TEXT NOT NULL,
	started_at        TEXT,
	finished_at       TEXT,
	input_tokens      INTEGER NOT NULL DEFAULT 0,
	output_tokens     INTEGER NOT NULL DEFAULT 0,
	cost_usd          DOUBLE PRECISION NOT NULL DEFAULT 0,
	tool_calls        INTEGER NOT NULL DEFAULT 0,
	duration_ms       INTEGER NOT NULL DEFAULT 0,
	error_code        TEXT,
	error_message     TEXT
);

CREATE INDEX runs_session_idx ON runs (session_id, queued_at);

-- The durable event log behind SSE resumption. `seq` is per-run and monotonic.
CREATE TABLE run_events (
	id          TEXT PRIMARY KEY,
	run_id      TEXT NOT NULL REFERENCES runs (id),
	seq         INTEGER NOT NULL,
	event_type  TEXT NOT NULL,
	payload_json TEXT NOT NULL,
	created_at  TEXT NOT NULL,
	UNIQUE (run_id, seq)
);

CREATE TABLE evidence_citations (
	id                    TEXT PRIMARY KEY,
	run_id                TEXT NOT NULL REFERENCES runs (id),
	session_id            TEXT NOT NULL REFERENCES sessions (id),
	knowledge_space_id    TEXT NOT NULL REFERENCES knowledge_spaces (id),
	domain_pack_id        TEXT NOT NULL,
	domain_pack_version   TEXT NOT NULL,
	target_context_json   TEXT NOT NULL,
	source_type           TEXT NOT NULL,
	source_revision       TEXT NOT NULL,
	relative_path         TEXT NOT NULL,
	content_hash          TEXT NOT NULL,
	locator_json          TEXT NOT NULL,
	bounded_excerpt       TEXT NOT NULL,
	excerpt_truncated     INTEGER NOT NULL DEFAULT 0,
	retrieval_tool_call_id TEXT NOT NULL,
	corpus_revision       TEXT NOT NULL,
	created_at            TEXT NOT NULL
);

CREATE INDEX evidence_citations_run_idx ON evidence_citations (run_id);
CREATE INDEX evidence_citations_path_idx ON evidence_citations (knowledge_space_id, relative_path);

CREATE TABLE answer_feedback (
	id          TEXT PRIMARY KEY,
	run_id      TEXT NOT NULL REFERENCES runs (id),
	user_id     TEXT NOT NULL REFERENCES users (id),
	rating      TEXT NOT NULL CHECK (rating IN ('helpful', 'not_helpful', 'problem_report')),
	comment     TEXT NOT NULL DEFAULT '',
	created_at  TEXT NOT NULL,
	UNIQUE (run_id, user_id)
);

-- ---------------------------------------------------------------------------
-- Maintenance and review
-- ---------------------------------------------------------------------------

-- No user_id and no session_id: signals are anonymized at creation so they can
-- outlive a deleted session and be shown to Reviewers without exposing a chat.
CREATE TABLE maintenance_signals (
	id                   TEXT PRIMARY KEY,
	knowledge_space_id   TEXT NOT NULL REFERENCES knowledge_spaces (id),
	domain_pack_id       TEXT NOT NULL,
	domain_pack_version  TEXT NOT NULL,
	kind                 TEXT NOT NULL,
	target_context_json  TEXT,
	topic                TEXT NOT NULL,
	missing_evidence_json TEXT NOT NULL DEFAULT '[]',
	affected_page_ids_json TEXT NOT NULL DEFAULT '[]',
	weight               INTEGER NOT NULL DEFAULT 1,
	dedupe_key           TEXT NOT NULL,
	corpus_revision      TEXT NOT NULL,
	status               TEXT NOT NULL CHECK (status IN ('open', 'in_cycle', 'proposed', 'dismissed')),
	created_at           TEXT NOT NULL,
	last_seen_at         TEXT NOT NULL,
	UNIQUE (knowledge_space_id, dedupe_key)
);

CREATE INDEX maintenance_signals_status_idx ON maintenance_signals (knowledge_space_id, status, weight);

CREATE TABLE proposal_batches (
	id                  TEXT PRIMARY KEY,
	knowledge_space_id  TEXT NOT NULL REFERENCES knowledge_spaces (id),
	title               TEXT NOT NULL,
	created_at          TEXT NOT NULL
);

CREATE TABLE wiki_proposals (
	id                   TEXT PRIMARY KEY,
	batch_id             TEXT NOT NULL REFERENCES proposal_batches (id),
	knowledge_space_id   TEXT NOT NULL REFERENCES knowledge_spaces (id),
	domain_pack_id       TEXT NOT NULL,
	domain_pack_version  TEXT NOT NULL,
	title                TEXT NOT NULL,
	rationale            TEXT NOT NULL,
	base_wiki_revision   TEXT NOT NULL,
	corpus_revision      TEXT NOT NULL,
	signal_ids_json      TEXT NOT NULL DEFAULT '[]',
	lint_json            TEXT NOT NULL DEFAULT '[]',
	status               TEXT NOT NULL CHECK (status IN ('lint_failed', 'pending_review', 'changes_requested', 'rejected', 'accepted', 'published', 'superseded')),
	created_at           TEXT NOT NULL
);

CREATE INDEX wiki_proposals_review_idx ON wiki_proposals (knowledge_space_id, status, created_at);

CREATE TABLE proposed_page_changes (
	id                   TEXT PRIMARY KEY,
	proposal_id          TEXT NOT NULL REFERENCES wiki_proposals (id),
	page_id              TEXT NOT NULL,
	template_id          TEXT NOT NULL,
	kind                 TEXT NOT NULL CHECK (kind IN ('create', 'update', 'delete')),
	diff                 TEXT NOT NULL,
	proposed_content     TEXT NOT NULL,
	citation_ids_json    TEXT NOT NULL DEFAULT '[]',
	review_scope_ids_json TEXT NOT NULL DEFAULT '[]'
);

CREATE INDEX proposed_page_changes_proposal_idx ON proposed_page_changes (proposal_id);

CREATE TABLE review_decisions (
	id              TEXT PRIMARY KEY,
	proposal_id     TEXT NOT NULL REFERENCES wiki_proposals (id),
	page_change_id  TEXT NOT NULL REFERENCES proposed_page_changes (id),
	reviewer_id     TEXT NOT NULL REFERENCES users (id),
	review_scope_id TEXT NOT NULL,
	decision        TEXT NOT NULL CHECK (decision IN ('accept', 'reject', 'request_changes')),
	comment         TEXT NOT NULL DEFAULT '',
	decided_at      TEXT NOT NULL,
	UNIQUE (page_change_id, reviewer_id, review_scope_id)
);

-- ---------------------------------------------------------------------------
-- Governance
-- ---------------------------------------------------------------------------

-- An Administrator has no default access to session content; this is the only door.
CREATE TABLE support_grants (
	id          TEXT PRIMARY KEY,
	session_id  TEXT NOT NULL REFERENCES sessions (id),
	granted_by  TEXT NOT NULL REFERENCES users (id),
	granted_to  TEXT NOT NULL REFERENCES users (id),
	reason      TEXT NOT NULL DEFAULT '',
	created_at  TEXT NOT NULL,
	expires_at  TEXT NOT NULL,
	revoked_at  TEXT
);

CREATE INDEX support_grants_session_idx ON support_grants (session_id, expires_at);

CREATE TABLE audit_events (
	id          TEXT PRIMARY KEY,
	actor_id    TEXT REFERENCES users (id),
	action      TEXT NOT NULL,
	subject_type TEXT NOT NULL,
	subject_id  TEXT NOT NULL,
	detail_json TEXT NOT NULL DEFAULT '{}',
	created_at  TEXT NOT NULL
);

CREATE INDEX audit_events_subject_idx ON audit_events (subject_type, subject_id, created_at);

CREATE TABLE user_quotas (
	user_id             TEXT PRIMARY KEY REFERENCES users (id),
	daily_token_limit   INTEGER NOT NULL DEFAULT 200000,
	daily_cost_limit_usd DOUBLE PRECISION NOT NULL DEFAULT 2.0,
	concurrent_turn_limit INTEGER NOT NULL DEFAULT 1,
	updated_at          TEXT NOT NULL
);
