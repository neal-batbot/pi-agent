# Phase 1 acceptance

Evidence against the three criteria in System Design §18, Phase 1, plus what a
reviewer should be sceptical about.

Verified 2026-07-25 against corpus revision
`sha256:8bd5daf9a0c9c8486ec919eab7a8f559e7ef6e763e66af905a1a280f0bf8e0c9`
(the real 3.2 GB NOVOSENSE workspace, not a fixture) and a live model endpoint.

## 1. One authenticated user completes a persisted session

Met. The platform boots, spawns and health-probes the Python Retrieval Service,
migrates SQLite, seeds and indexes the Wiki, and serves the API behind a token.

```
wiki-platform listening on http://127.0.0.1:8609
  corpus revision: sha256:8bd5daf9…0bf8e0c9
  domain pack:     novosense-mcu-dsp@0.1.0
  wiki:            /tmp/wiki-live2/wiki (14 pages, seeded)
```

An unauthenticated request to any `/api/` route returns 401. Sessions, messages,
runs, run events and citations persist; a reconnecting SSE client resumes from
`Last-Event-ID` with no gap and no duplicate sequence number.

## 2. No general bash / write / edit tool is available

Met, and asserted rather than assumed. A real `AgentSession`, built exactly as the
platform builds it, reports:

```
get_dependency_context, read_evidence_range, read_wiki_page,
report_unresolved, resolve_target, search_evidence, search_wiki
```

None of `bash`, `read`, `write`, `edit`, `grep`, `find`, `ls`. Enforced four ways
and checked by `assertToolSurface()` before the first token — see
[ADR 0008](adr/0008-tool-confinement-without-a-sandbox.md).

## 3. Every answer has valid evidence or an explicit unresolved state

Met for the behaviours the golden set covers. Two live runs, verbatim:

**Refuses to guess a version.** Asked "NS800RT1025 有哪些封装和引脚数？" with no
revision named, the Agent resolved the target, found twelve document revisions and
stopped:

> 请确认使用哪个文档版本？可用选项：Preliminary_V0.8（当前默认）、Rev0.5、V1.0 …
> 对于封装和引脚数问题，最权威的来源是 **Datasheet**。

**Answers with citations once the version is confirmed.** Asked the same question
with `V1.0`, it ran five tool calls — `resolve_target`, `search_wiki`, two
`search_evidence`, `read_evidence_range` — produced three citations into
`NS800RT1025 数据手册_V1.0.md` at lines 294-297, 3111-3114 and 290-320, and
answered with a table of six ordering codes that matches `models.jsonl` exactly.

Note the ordering: the Wiki was searched before Raw Sources, and the claim
classifier routed a packaging question to the datasheet without being told to.

## Test coverage

| Suite | Tests |
|---|---:|
| `wiki-contracts` | 64 |
| `wiki-db` | 32 |
| `wiki-pages` | 33 |
| `wiki-retrieval-client` | 13 |
| `wiki-pack-mcu-dsp` | 93 |
| `wiki-worker` | 53 |
| `apps/wiki-web` | 101 |
| `wiki-retrieval-service` (pytest, real corpus) | 62 |
| **Total** | **451** |

`npx tsgo --noEmit` and `biome check --error-on-warnings` are clean across all of
it.

## Three bugs the end-to-end run found

Recorded because each was invisible to the unit tests and each was a real defect,
not a rough edge.

1. **A failed run reported success.** With an invalid model key the stream was
   `run_start, message_end, run_end{outcome:"completed"}` — an empty answer
   presented as a finished one. Pi does not throw on a provider error; it records
   `stopReason:"error"` on the assistant message and finishes the turn, and the
   normalizer was discarding that along with the rest of `message_end`.

2. **The tool-call budget was never charged.** `AgentSession` assigns
   `agent.beforeToolCall` itself — that is how it bridges the extension `tool_call`
   hook. Installing the platform gate by assignment silently disabled the Domain
   Pack's own gate *and* the counter that enforces the twelve-call limit. The gates
   now chain, and the budget is charged once in the outer gate.

3. **The gateway's model definition was incomplete.** `input` and `cost` are not
   optional in practice: the provider streamer reads `model.input` before sending
   anything. Omitting them failed at request time with a `TypeError` rather than at
   configuration time.

## Known limitations, carried into later phases

- **`read_evidence_range` citations are typed `document`.** The retrieval `read`
  operation returns a revision but not a source type, so a citation produced by
  reading a range does not inherit `datasheet`/`reference_manual`. This fails safe
  — such a citation will not satisfy `validateClaimAuthority` for an electrical or
  register claim — but it under-reports authority and should be fixed by having the
  service return the indexed source type.
- **No Docker sandbox.** Deferred to Phase 2 with reasons and conditions in
  [ADR 0008](adr/0008-tool-confinement-without-a-sandbox.md).
- **No persistent queue.** Admission refuses with 409/503 rather than queueing.
  Honest for one user; Phase 2 needs the real queue.
- **Usage and cost are recorded as zero.** The run record has the columns and the
  plumbing; the provider's token counts are not yet mapped into them, so the
  per-user quota and the platform budget breaker cannot be enforced yet.
- **Glossary content is unreachable by retrieval.** `glossary.jsonl` is hashed into
  the corpus revision but never indexed. Served from the Wiki Seed for now, tracked
  as golden case `missing-evidence-glossary-gap-zh` and in the Wiki's
  `open-questions` page.
- **The golden set has not been run end to end against the live model.** The scorer
  is tested against recorded runs; recording all 22 cases needs a model budget
  decision, which is a product-level call.

## Reproducing

```bash
export MCU_CORPUS_ROOT=/path/to/mcu:dspSDK
export WIKI_RETRIEVAL_TOKEN=$(openssl rand -hex 16)
export WIKI_ACCESS_TOKEN=$(openssl rand -hex 16)
export WIKI_MODEL_API_KEY=...            # never committed, never sent to the browser
export WIKI_MODEL_BASE_URL=https://api.anthropic.com
export WIKI_MODEL_ID=claude-sonnet-5

cd apps/wiki-web && npm run build && npm start
```

Then open `http://127.0.0.1:8604` and paste the access token.
