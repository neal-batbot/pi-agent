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
