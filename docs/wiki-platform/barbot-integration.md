# Integrating with Barbot for multi-user, RBAC and billing

How the Wiki Platform plugs into Barbot (`shipany-tanstack`) instead of building
its own Phase 2 control plane.

## Why this is the right move

Phase 2 of the system design is "add organizations, memberships, roles, quotas,
users, and a budget circuit breaker". Barbot already has all of it, in production
shape: better-auth, Stripe, a credits ledger, RBAC with init/assign scripts, and —
decisively — a **contract designed for exactly this**:

> The platform (control plane) runs the web app + billing; the Harvey agent
> workbench (execution plane) runs the heavy agent workloads and plugs into the
> platform through a thin token / usage / balance contract.

The Wiki Platform is a second execution plane. `gateway/server.mjs` in that repo
already proxies `pi-agent-web` behind a Barbot session, so the pattern has a
working precedent.

What must **not** move to Barbot: Knowledge Spaces, Domain Packs, evidence,
citations, the Wiki, proposals and review scopes. Those are the product. Barbot
supplies identity and money; the execution plane supplies knowledge and keeps the
corpus on the machine next to it.

## The contract, as it actually exists

From `sdk/barbot-agent-sdk.mjs` and `src/modules/agent-gateway/service.ts`:

| Direction | Call | Purpose |
|---|---|---|
| user → platform | `POST /api/agent/device/code` + `/token` | OAuth-style device login, returns a durable API key |
| user → platform | `POST /api/agent/token` | 15-minute HS256 JWT, `{iss:"barbot", scope:"agent", sub:userId}` |
| executor (offline) | `verifyAgentToken(jwt, AGENT_JWT_SECRET)` | `{userId}` or null — no round trip per request |
| executor → platform | `GET /api/internal/balance?userId&scene&units` | pre-flight affordability |
| executor → platform | `POST /api/internal/usage` | deduct credits, **idempotent on `externalId`** |

Both internal calls authenticate with `x-internal-token`.

Scenes and prices live in `SCENE_PRICING`: `chip_compare` 10, `ai_fae_answer` 1,
`agent_task` 5 credits, overridable from the config table. Token-metered work bills
at `TOKENS_PER_UNIT = 100_000` tokens per unit.

## Five changes, in the order to make them

### 1. Swap the auth layer — the smallest change, and the one already designed for

`apps/wiki-web/src/server/auth.ts` compares one shared token and sets
`context.userId`. Replace the body with `verifyAgentToken`; keep the function
signature and the `context.userId` contract.

Nothing downstream changes, because every store query already carries `user_id` in
its `WHERE` clause rather than checking ownership after loading. That was built
this way for this moment.

```ts
export function authenticate(context: ApiRequestContext, secret: string): void {
  const claims = verifyAgentToken(readBearer(context), secret);
  if (!claims) throw unauthorized("A valid Barbot agent token is required");
  context.userId = claims.userId;
}
```

Keep the query-parameter fallback: `EventSource` cannot set headers, and the SSE
endpoint needs it until the browser is served from the same origin as a cookie.

### 2. Users become references, not records

`ensureSpaceAndUser()` currently seeds one hard-coded user. It becomes
`ensureUser(barbotUserId)` — an upsert on first sight, so foreign keys hold and the
`users` table is a local index of Barbot identities, not a second source of truth.
Never mirror emails, names or roles; ask Barbot.

Membership and role come from Barbot RBAC. Reviewer scope (`family-ns800rt`,
`peripheral-adc`, …) stays local, because it is Domain Pack vocabulary that Barbot
has no reason to know.

### 3. Point the Model Gateway at Barbot's OpenAI-compatible gateway

The wiki platform then holds **no provider key at all**, and model spend is metered
where the credits live:

```
WIKI_MODEL_BASE_URL=$BARBOT_OPENAI_BASE_URL
WIKI_MODEL_API=openai-completions
WIKI_MODEL_API_KEY=<Barbot-issued gateway key>
```

`createModelGateway` needs no code change — it already takes base URL, API flavour
and key as configuration. `docs/barbot-adoption-plan.md` in this repo already lists
the environment variables.

If a direct provider is kept instead, usage must be reported explicitly (step 5),
and the platform is back to holding a real provider key.

### 4. Pre-flight the balance in admission control

`AgentHost.admit()` already refuses a turn for two reasons — session busy, platform
full. Insufficient credit is the third, and it belongs in the same place:

```ts
const { sufficient, balance } = await svc.checkBalance({ userId, scene: "wiki_answer" });
if (!sufficient) throw new InsufficientCreditsError(balance);
```

Surface it as `402` with the balance, not `500`. This is where the design's
"platform budget circuit breaker" actually lives.

### 5. Report usage when the run ends

In `AgentHost.run()`'s `finally`:

```ts
await svc.reportUsage({
  userId,
  scene: "wiki_answer",
  units: Math.max(1, Math.ceil((usage.inputTokens + usage.outputTokens) / TOKENS_PER_UNIT)),
  externalId: runId,          // UUIDv7, unique per run
  description: `wiki answer · ${usage.toolCalls} tools`,
});
```

`reportUsage` is idempotent on `externalId`, and `runId` is already a unique
UUIDv7, so a retry after a network failure cannot double-charge. Report on *every*
terminal outcome including `error` and `unresolved` — those runs consumed tokens
too, and silently eating them is how a per-use product loses money.

**This step is the reason the token accounting had to be fixed first.** Until
2026-07-25 the run record carried `inputTokens: 0`, so any billing built on it
would have charged one unit for everything. A measured run now reports:

```json
{"inputTokens": 47799, "outputTokens": 862, "toolCalls": 7, "durationMs": 33864}
```

— 48,661 tokens for a single packaging question, which is one Barbot unit. That
number is the whole pricing conversation.

## Add a `wiki_answer` scene

Do not reuse `agent_task`. The cost shape is different: a wiki answer is one turn
with 5–7 bounded tool calls and roughly 50k tokens, dominated by evidence excerpts
rather than by model reasoning. Flat per-task pricing at `agent_task`'s 5 credits
would over-charge a clarifying question that used one tool call and under-charge a
cross-family comparison.

Add to `SCENE_PRICING` in `src/modules/agent-gateway/service.ts`:

```ts
wiki_answer: { configKey: 'wiki_answer_cost_credits', fallback: 3 },
```

and bill per 100k-token unit as above. A clarifying question that stops at
`resolve_target` costs one unit; so does a fully cited answer — which is the right
incentive, because asking rather than guessing is the behaviour to encourage.

## Deployment shape

```
Barbot (control plane)          Wiki Platform (execution plane)
  better-auth, Stripe             8-core box beside the corpus
  credits, RBAC                   Retrieval Service (Python)
  OpenAI-compatible gateway  ←→   Pi Agent workers
  /api/internal/{balance,usage}   Git-backed Wiki, SQLite→Postgres
```

The corpus never leaves the execution plane; Barbot never sees a Knowledge Session.
That satisfies both the design's privacy model (§13) and Barbot's own split.

Serve the browser client from Barbot's origin and proxy `/api/*` to the execution
plane — `gateway/server.mjs` is the working template, including its per-user path
ownership check.

## What this does not solve

- **Reviewer scopes.** Barbot RBAC grants roles; which chip families a reviewer may
  approve is Domain Pack vocabulary and stays in `review_scope_grants`.
- **Docker sandboxing.** Multi-user identity does not make in-process execution
  safe. [ADR 0008](adr/0008-tool-confinement-without-a-sandbox.md) still has to be
  discharged before the second user exists.
- **The persistent queue.** Barbot has no opinion about six Agent slots. Admission
  control stays local.
- **`costUsd` is still zero** unless per-million rates are configured on the model.
  Token counts are real; the dollar figure is not, so drive billing from tokens
  until the rates are set.

## Order of work

1. Add the `wiki_answer` scene to Barbot. One constant, one config key.
2. Swap `auth.ts` to `verifyAgentToken`, add `ensureUser` upsert. Route tests
   already inject `context.userId`, so they need no change — which is the signal
   that the seam was in the right place.
3. Point the Model Gateway at Barbot's OpenAI-compatible gateway; delete the
   provider key from the execution plane's environment.
4. Add balance pre-flight and usage reporting to `AgentHost`.
5. Move SQLite → PostgreSQL (ADR 0007 was written for this) and put the Docker
   sandbox in before inviting the second user.
