-- Files a user attaches to a session, mounted read-only at /uploads for the
-- Agent's investigation. Text-only and small by policy (the platform enforces
-- a per-file and per-session cap), so content lives inline in the row and is
-- deleted together with the session.

CREATE TABLE session_attachments (
	id          TEXT PRIMARY KEY,
	session_id  TEXT NOT NULL REFERENCES sessions (id),
	filename    TEXT NOT NULL,
	content     TEXT NOT NULL,
	size_bytes  INTEGER NOT NULL,
	created_at  TEXT NOT NULL,
	UNIQUE (session_id, filename)
);

CREATE INDEX idx_session_attachments_session ON session_attachments (session_id);
