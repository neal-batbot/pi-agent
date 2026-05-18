# Supabase Agent Trace Schema

This package keeps the canonical Postgres/Supabase schema for storing full agent sessions as training-ready traces.

The schema lives in `sql/supabase-agent-trace.sql` and uses the private `agent_trace` schema. It is designed to be reused by:

- `pi-agent` trace imports and wrapped-agent runs
- `craft-agents-oss` session export/sync jobs
- `barbot` or other Supabase-backed dashboards

## Storage Model

Use three layers:

1. Local raw files remain the first source of truth.
2. Supabase Storage keeps compressed raw JSONL or large artifacts.
3. Supabase Postgres keeps searchable indexes, derived messages, tool calls, and training examples.

## Tables

- `agent_trace.sessions`: one Codex/Craft/Pi session or thread.
- `agent_trace.turns`: one user turn and its execution context.
- `agent_trace.events`: append-only raw event stream. This is the replay source of truth.
- `agent_trace.messages`: derived text messages for search and supervised fine-tuning.
- `agent_trace.tool_calls`: derived function, shell, MCP, patch, web, and image calls.
- `agent_trace.artifacts`: large outputs or raw files stored outside Postgres.
- `agent_trace.training_examples`: curated, redacted examples for training/eval.
- `agent_trace.import_runs`: importer job bookkeeping.

## Data Size Rule

- Keep short message/tool fields in Postgres.
- Store raw JSONL and large outputs in Supabase Storage.
- Use `raw_storage_path`, `storage_path`, `sha256`, and `byte_size` to link records back to immutable raw data.

Recommended thresholds:

- `<= 64KB`: store in Postgres.
- `64KB..1MB`: store in Postgres only when frequently queried.
- `> 1MB`: store in Storage and keep only a summary/path in Postgres.

## Security

All tables enable RLS. For Supabase, keep writes server-side with a service role or explicit backend API. Do not expose raw traces directly to `anon`.

Training exports should read from `training_examples`, not directly from `events`, unless a redaction pass has already run.
