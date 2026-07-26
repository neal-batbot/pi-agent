# ADR 0008 — Tool confinement in Phase 1 without a Docker sandbox

Status: accepted
Date: 2026-07-25
Relates to: System Design §6, §10, §18

## Context

The design requires each Agent task to run in a restricted Docker sandbox: non-root,
read-only root filesystem, dropped capabilities, resource limits, sources mounted
read-only, network reachable only to the Retrieval Service and Model Gateway.

Phase 1 has one user and runs the worker in-process. Building the container
supervisor now would be the largest piece of work in the phase, and it would defend
against a threat — a hostile user reaching the host — that a single-user slice does
not yet have.

What Phase 1 *does* have to defend against is the failure that survives into every
later phase: an ordinary user reaching a shell, the filesystem, or the network
through the Agent. That is a property of the tool surface, not of the container.

## Decision

Phase 1 confines the Agent by construction and asserts the result. Docker sandboxing
is deferred to Phase 2, where multi-user isolation makes it load-bearing.

Four independent mechanisms, because tool exposure is the single failure that would
turn this product into a remote shell:

1. `noTools: "builtin"` removes Pi's `read`, `write`, `edit` and `bash` entirely.
2. `tools: KNOWLEDGE_TOOL_NAMES` allowlists exactly the seven contracted names.
3. `DefaultResourceLoader` runs with `noExtensions`, `noSkills` and an empty,
   platform-owned `agentDir` — not the operator's `~/.pi` — so nothing on the host's
   disk can inject a capability.
4. `assertToolSurface()` reads back `session.getActiveToolNames()` before the first
   token and refuses to serve the session on any mismatch.

Two enforcement points share one pure function. `evaluateToolCall` runs in the pack's
`tool_call` extension hook *and* on `agent.beforeToolCall`. The inner gate sees only
calls that reached a registered pack tool; the outer one sits on the agent and also
catches anything a future pack, a future Pi version, or a registration bug might
expose. Sharing the function means they cannot disagree about what is allowed — only
about what they can see.

## Consequences

Verified, not assumed: a real `AgentSession` built exactly as the platform builds it
reports

```
get_dependency_context, read_evidence_range, read_wiki_page,
report_unresolved, resolve_target, search_evidence, search_wiki
```

and none of `bash`, `read`, `write`, `edit`, `grep`, `find`, `ls`. That assertion is
a test, so a regression fails CI rather than reaching a user.

What remains missing until Phase 2, and must not be forgotten:

- No per-session filesystem isolation. Acceptable now because the session has no
  filesystem tool at all, but it is the difference between "cannot" and "may not".
- No CPU or memory ceiling per task. Wall-clock, tool-call and output budgets are
  enforced in-process; a runaway native allocation is not.
- No network egress policy. The session has no network tool, but the process it runs
  in does.

Phase 2 must add the container before the second user exists, not after.

## Alternatives considered

**Ship the Docker sandbox in Phase 1.** Correct eventually, wrong now: it is the
largest work item in the phase and defends a threat model the phase does not have.

**Rely on the sandbox instead of the tool allowlist.** Rejected outright. A sandbox
limits the blast radius of a shell; it does not stop the Agent from having one. The
allowlist is the primary control and the container is defence in depth, not the
other way round.
