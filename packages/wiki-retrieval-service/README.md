# wiki-retrieval-service

The platform's Retrieval Service: a thin, bounded HTTP wrapper around the existing
NOVOSENSE MCU corpus lookup implementation (`tools/mcu_find_core.py` in the data
workspace).

It exists so that the search logic has exactly one implementation. Pi Extensions,
the Maintainer worker and any debugging adapter all call this service; none of them
re-derive ranking, revision validation or snapshot checking.

## What it adds on top of `mcu_find_core`

The Python core is used unmodified. This service layers on the boundary concerns
that a shared, agent-facing service needs and a CLI does not:

- **bounded output** — the core returns full section content and full function
  implementations. Anything crossing this boundary is truncated to a declared cap
  and marked `truncated` with a locator to continue from.
- **snapshot validation caching** — `Finder.validate_snapshot(family)` stats every
  indexed source for that family. Correct, but too slow to run per request; results
  are cached per `(corpus_revision, family)` with a short TTL. The per-file sha256
  check inside `read` is *not* cached, because that one is the security-relevant one.
- **connection pooling** — `sqlite3.Connection` is not thread-safe, so a small pool
  of `Finder` instances backs the threading HTTP server.
- **structured errors** — `MODEL_NOT_FOUND` carries its suggestions as a JSON blob
  inside the message string; the service parses it into `error.details.suggestions`
  so no client ever parses an error message.
- **two derived operations** — `facets` and `dependency-context`, both composed from
  existing `Finder` primitives.
- **revision pinning** — a request may declare `expected_corpus_revision`; a mismatch
  is rejected before any synthesis happens.

## Running

```bash
export MCU_CORPUS_ROOT=/path/to/mcu:dspSDK
export WIKI_RETRIEVAL_TOKEN=$(openssl rand -hex 16)
python3 -m wiki_retrieval --host 127.0.0.1 --port 8611
```

The control plane normally starts this itself; see
`apps/wiki-web/src/server/retrieval-supervisor.ts`.

## Endpoints

All responses share the envelope
`{ok, schema_version, corpus_revision, operation, data | error}`.

| Method | Path | Backed by |
|---|---|---|
| GET | `/healthz` | index manifest (no auth) |
| POST | `/v1/resolve` | `Finder.resolve_model` |
| POST | `/v1/sources` | `Finder.sources` |
| POST | `/v1/search` | `Finder.search`, fanned out over `source_types[]` |
| POST | `/v1/read` | `Finder.read` |
| POST | `/v1/facets` | derived |
| POST | `/v1/dependency-context` | derived |
| POST | `/v1/doctor` | `Finder.doctor` |

## Tests

```bash
python3 -m pytest packages/wiki-retrieval-service/tests
```

Tests that need the real corpus skip themselves unless `MCU_CORPUS_ROOT` points at
a workspace containing a built `model_corpus/mcu_index.sqlite`.
