# ADR 0007 — SQLite first, PostgreSQL-compatible from day one

Status: accepted
Date: 2026-07-25
Supersedes: nothing
Relates to: [System Design §8](../../../../../../纳芯微MCU处理/mcu_722/mcu:dspSDK/docs/LLM_WIKI_PLATFORM_SYSTEM_DESIGN.md)

## Context

The system design makes PostgreSQL the authoritative application database. Phase 1
is a single-user vertical slice that must run on a laptop and on a bare Ubuntu host
with no database server, no container runtime and no build toolchain.

Standing up PostgreSQL to prove that one user can complete one persisted session
buys nothing, and it puts an operational dependency in front of the work that
actually needs proving: tool confinement, evidence validity and streaming.

## Decision

Phase 1 persists to SQLite through Node's bundled `node:sqlite`. Phase 2 swaps the
driver, not the queries.

To make that a swap rather than a rewrite, all SQL is written in PostgreSQL dialect
and the constraints are enforced by tests:

- `$1..$n` parameters everywhere. `SqliteDriver` rewrites them to `:pN` named
  parameters — not `?`, because `node:sqlite` binds `?` positionally, which would
  silently break the PostgreSQL semantics of reusing one parameter in several
  positions.
- No `SERIAL`, `AUTOINCREMENT`, `WITHOUT ROWID`, `PRAGMA`, `ON CONFLICT`,
  `RETURNING` or `STRICT` in any migration. A test asserts their absence.
- UUIDv7 text primary keys, generated in Node. Time-ordered so index locality and
  chronological sort survive the move, and stable across the driver change.
- ISO-8601 UTC text timestamps, `INTEGER` for counters and 0/1 booleans,
  `DOUBLE PRECISION` for cost.
- The full 16-table schema is created now, even though Phase 1 writes only part of
  it, so Phase 2 is a code change rather than a migration that rewrites live tables.

## Consequences

Accepted costs:

- `node:sqlite` is flagged experimental and requires Node ≥ 22.5. The `wiki-*`
  packages declare that engine constraint.
- No concurrent writers. Fine for one control-plane process; it is one of the
  triggers for the Phase 2 move, not a surprise.
- Some PostgreSQL features are unavailable to us for now — `ON CONFLICT` upserts in
  particular — so the code performs read-then-write inside a transaction where it
  would otherwise upsert.

What we get:

- Zero-dependency startup, which keeps the Phase 1 acceptance criteria about the
  Agent rather than about the operator's environment.
- The migration to PostgreSQL is testable ahead of time, because the SQL is already
  the SQL that will run there.

## Alternatives considered

**PostgreSQL in Docker from the start.** Rejected for Phase 1 only: it adds a
runtime dependency to prove something unrelated to the database. It becomes correct
the moment there is more than one worker process.

**`better-sqlite3`.** Faster and stable, but a native module needs a build toolchain
on the target host — exactly the dependency this decision is avoiding.

**An ORM.** Would hide the dialect differences this ADR is trying to keep visible.
