-- User-scoped preferences, one row per user, created on first save.
--
-- Kept apart from user_quotas on purpose: quotas are an operator's control
-- surface, settings are the user's own. model_id stores the user's selected
-- model; NULL (or a value the platform no longer offers) means the platform
-- default.

CREATE TABLE user_settings (
	user_id     TEXT PRIMARY KEY REFERENCES users (id),
	model_id    TEXT,
	updated_at  TEXT NOT NULL
);
