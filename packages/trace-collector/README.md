# trace-collector

Local-first agent trace collector that imports Codex local data and wraps third-party CLI agents (`claude-code`, `cursor`, `hermes`, `openclaw`) into a unified Postgres schema.

## Commands

- `trace-collector init`
  - Create required tables in local Postgres.
- `trace-collector import codex [--since YYYY-MM-DD]`
  - Import Codex local traces from `~/.codex`.
- `trace-collector run --agent <name> [--goal "<text>"] [--verify "<cmd>"]... -- <cmd ...>`
  - Wrap and observe local agent execution.
- `trace-collector normalize [--thread <id>] [--all]`
  - Build canonical steps, inferred memories, and outcomes from raw events.
- `trace-collector inspect threads|steps|memories|events|outcomes [--thread <id>] [--limit N]`
  - Inspect collected data.
- `trace-collector export trace|steps|memory|html [--thread <id>] [--output <path>]`
  - Export training-oriented JSONL.

## Environment

- `TRACE_COLLECTOR_DATABASE_URL`
  - Postgres connection string.
  - Default: `postgres://postgres:postgres@localhost:5432/agent_trace`
- `TRACE_COLLECTOR_SUPABASE_DATABASE_URL`
  - Supabase/Postgres connection string for `trace-collector supabase *`.
  - Kept separate from `TRACE_COLLECTOR_DATABASE_URL` so local collector commands cannot accidentally write to the training database.
  - Supabase pooler example: `postgresql://postgres.kpnfckumhfutdptztylr:[YOUR-PASSWORD]@aws-1-ap-south-1.pooler.supabase.com:6543/postgres`

## Supabase / Training Schema

- `sql/schema.sql`
  - Local trace-collector schema used by the current CLI.
- `sql/supabase-agent-trace.sql`
  - Reusable Supabase/Postgres schema for complete agent session storage and downstream training datasets.
  - Mirrored in `craft-agents-oss/packages/agent-trace-schema`.
  - See `docs/supabase-agent-trace-schema.md` for the storage model and size/security guidance.
- `src/supabase-orm.ts` and `src/supabase-schema.ts`
  - Drizzle ORM connection and typed table definitions for the shared Supabase schema.
  - Uses `postgres(..., { prepare: false })` for Supabase transaction pooler compatibility.

Supabase commands:

- `trace-collector supabase init`
  - Apply the idempotent `agent_trace` schema.
- `trace-collector supabase sync codex [--since YYYY-MM-DD]`
  - Import Codex JSONL and local Codex SQLite events into `agent_trace.sessions`, `turns`, `events`, `messages`, and `tool_calls`.
- `trace-collector supabase inspect sessions|events|training [--limit N]`
  - Inspect synced Supabase rows.
