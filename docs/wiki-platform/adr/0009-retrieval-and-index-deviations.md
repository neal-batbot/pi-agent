# ADR 0009 — Reuse the Python corpus lookup; hand-roll the Wiki index

Status: accepted
Date: 2026-07-25
Relates to: System Design §6, §11

## Context

Three implementation choices deviate from what the system design or a first reading
of it would suggest. Each is recorded here so the next person does not "fix" them.

## Decision 1 — the Retrieval Service wraps `mcu_find_core.py` unmodified

The data workspace already contains a lookup implementation over a 100 MB SQLite
index with content hashes, a corpus revision and snapshot validation, covered by
pytest. Rewriting it in TypeScript would re-derive resolution, FTS ranking, symbol
lookup and staleness detection, and would need all of it re-verified against a
3.2 GB corpus.

The service adds only the concerns a shared, agent-facing boundary has and a CLI
does not: output bounding, a snapshot-validation cache, connection pooling,
structured errors, and two derived operations composed from existing primitives.
The Python core is not edited.

Two adaptations at the boundary, both documented in code:

- The core returns whole section bodies and whole function implementations. A CLI
  user scrolls; a model's context window does not. Everything crossing the boundary
  is capped and marked truncated with a locator to continue from.
- `Finder` opens its SQLite connection with `check_same_thread=True`, right for a
  single-threaded CLI and wrong for a pooled server. The connection is reopened with
  the check disabled; the pool guarantees one thread owns a `Finder` at a time.

## Decision 2 — the Wiki index is an in-memory BM25, not SQLite FTS5

Two reasons, either sufficient:

- Node's bundled `node:sqlite` is compiled without FTS5. Adding a native SQLite
  build would reintroduce the toolchain dependency ADR 0007 removed.
- FTS5's default tokenizer treats a run of Chinese as one token. This corpus is
  Chinese datasheets alongside English SDK identifiers, so FTS5 would make the
  Chinese half effectively unsearchable — the failure would be silent, appearing as
  "the Wiki has no page on this".

The tokenizer emits overlapping CJK bigrams and splits identifiers on `_` and
camelCase, so `ADC_Init` matches a query for `ADC`, and `工作电压` matches inside
`最大工作电压参数`. A Wiki is thousands of sections, not millions; an in-memory index
is the right size of solution.

## Decision 3 — `report_unresolved` does not set `terminate`

The plan called for it. Pi's `terminate` stops the agent after the current tool
batch, which would end the run before the model could tell the user *what* was
missing. An unresolved answer the user never sees is worse than no tool at all. The
tool returns an instruction to state the gap plainly and offer no guess.

## Consequences

- The platform depends on a Python 3 runtime beside Node. Acceptable: the retrieval
  service is already a separate process in the target deployment.
- The Wiki index is rebuilt in memory on every process start and whenever the Wiki
  revision changes. At seed scale this is milliseconds; if the Wiki reaches tens of
  thousands of sections this decision should be revisited.
- `model_corpus/glossary.jsonl` (838 records) is hashed into the corpus revision but
  never loaded into the SQLite index, so `search_evidence` cannot reach glossary
  content. Phase 1 serves those definitions from the Wiki Seed's glossary page, and
  the gap is registered both in the Wiki's open-questions page and as a golden case
  (`missing-evidence-glossary-gap-zh`). Fixing it means changing the corpus builder,
  which is a decision for the data repository.
