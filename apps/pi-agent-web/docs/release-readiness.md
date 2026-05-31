# Pi Agent Web Release Readiness

This document tracks the current beta readiness state for Pi Agent Web.

## Release Shape

Pi Agent Web is a browser control plane, not a replacement for `packages/web-ui`.

- `packages/web-ui`: chat, message rendering, streaming, model/thinking selectors, tool renderers, artifacts.
- `apps/pi-agent-web/client`: project/workspace/session shell, workbench, package market, plugin action entry points.
- `apps/pi-agent-web/server`: HTTP/WS API, project store, workspace discovery, session history, package jobs, plugin and workbench routes.
- `apps/pi-agent-web/sessiond`: long-lived Pi Coding Agent runtime lifecycle and event relay.

## Closed For Beta

- Main chat is mounted through `pi-chat-panel` from `packages/web-ui`.
- `RemotePiAgentSession` converts JSONL history and daemon WebSocket events into web-ui Agent state.
- The web-ui model selector is enabled and routes model changes through the scoped Pi Agent Web session API.
- Session selection uses a load controller so stale hydrations cannot reattach an old remote session.
- Browser reload restores the selected project, workspace, session, JSONL history, and model selection through persisted shell state plus session history hydration.
- Session summary status is updated from daemon events so chrome and chat state stay aligned.
- Session lifecycle controls are persisted to the Workbench event store; failed controls are written as error audit events instead of only showing transient chrome errors.
- Persisted model selections are restored into sessiond before normal prompts and trusted plugin prompt actions, so server restarts do not silently fall back to a default model on the next turn.
- Workspace selection treats chat/session loading as the primary path; files, git, diff, activity, packages, and runtime resources degrade into Workbench errors instead of blocking session hydration.
- Stale `streaming` session metadata is marked `error` on server startup and audited to the Workbench timeline so interrupted runtimes do not appear active after restart without explanation.
- Accepted prompts are persisted while a session is streaming, so an interrupted server restart exposes a `resume-interrupted` route to requeue the last accepted prompt instead of losing it silently.
- Interrupted prompt metadata is returned with session history, and the browser exposes a Resume interrupted run action when recovery is available.
- `write` and `edit` use app-local web-ui tool renderers to avoid large JSON cards in chat.
- Artifacts are bridged through the web-ui artifact tool state model.
- Workbench events are normalized for timeline, files, terminal, artifacts, packages, plugins, and errors.
- Client-originated Workbench error audits are persisted through the scoped workspace activity API, while still rendering immediately in the current browser.
- Package catalog browsing is cached.
- Package catalog results are persisted on disk and reused when `pi.dev/packages` is temporarily unavailable.
- Package catalog parsing prefers current `pi.dev` `data-package-card` metadata and falls back to legacy heading parsing, so package card layout changes are less likely to expose an empty marketplace.
- Package catalog responses expose live, memory-cache, or disk-cache metadata plus the official result range count, and the Package Market can page through catalog results instead of implying the first page is complete.
- Package detail views route through `GET /api/packages/:name` before install and show install command, resource type, links, and risk explanation in the package market.
- Package detail views are cleared when the catalog search/filter/page changes so install decisions do not show stale package context.
- Package install/remove/update run as server-side jobs with persisted status.
- Package jobs recover from restart interruption and timeout stale queued/running jobs.
- Package jobs can be cancelled from the control plane; cancellation before runner start prevents package-manager execution, install/remove/update run in a killable worker process, repeated cancel requests are audit-idempotent, and late package-manager results cannot overwrite cancellation.
- Cancelled, failed, or unresolved package jobs mark the package/resource view as stale until the user reloads installed packages and runtime resources.
- Package mutation failures are written to the Workbench timeline as error audit events instead of only appearing as transient package panel text.
- Enqueued prompts can be aborted before a slow runtime startup completes; aborted startup work does not later execute a stale prompt.
- Workspace-action guard only accepts successful `write`, `edit`, or `artifacts` tool completions; failed or merely-started tool calls do not satisfy file/artifact creation requests.
- Package install requires explicit `trustAccepted` confirmation.
- Privileged extension package installs show an explicit extension-code trust prompt, and dismissing the prompt does not send an install request.
- Trusted plugin actions require explicit `trustAccepted` confirmation and route through server/sessiond.
- Trusted plugin action failures are written to Workbench as error events with plugin, action, session, and workspace context.
- Plugin panels and actions require explicit trusted permissions, and prompt actions require `runSessionPrompt`.
- Web plugin panels are declarative manifest panels only; viewing a panel writes a Workbench audit event and never executes third-party browser code.
- Invalid local trusted plugin manifests are returned as visible Action palette diagnostics instead of being silently skipped.
- Installed runtime skill, prompt, agent, and command resources appear in the Action palette and can be invoked against the selected session through the scoped prompt API.
- Installed extension and theme resources remain visible as runtime-only resources and are not exposed as prompt actions.
- Disabled runtime resources remain visible for context but cannot be invoked from the Action palette.
- Extension UI requests reject stale sessions, double responses, and expired responses.
- Extension UI requests delivered over the selected session WebSocket are shown as browser dialogs and respond through the server-side extension UI API; third-party package code still never executes in the browser.
- Missing built client assets return an actionable HTML development hint instead of a bare JSON 404.
- Production-style static serving resolves built client assets with explicit content types and rejects paths that escape `dist/client`.
- `GET /api/health` exposes a non-sensitive readiness probe with model, runtime, package job counters, and degraded readiness issues when models are unavailable or package jobs failed.
- Browser entry bundle smoke covers the Pi Agent Web client entry, `pi-chat-panel`, session host, and file operation renderers.
- Browser contract smoke is part of `npm run check` and verifies the packaged client still exposes the critical session hydrate, chat, package job cancel, plugin panel entry points, and non-blocking Workbench/package load behavior.
- Browser E2E smoke is part of `npm run check` and launches Playwright Chromium against a fake Pi Agent Web API to verify `Add project -> Workspace discovery -> New session -> archive/restore session -> abort/stop runtime controls -> history hydrate loading -> pi-chat-panel -> extension UI request dialog/response -> web-ui model selector -> browser reload restore -> compact write preview without JSON fallback -> Workbench Overview, Diff, Terminal, and Artifacts activity -> trusted plugin action with Workbench audit -> optimistic user prompt before slow POST completes -> package detail view -> trusted package install/manage -> completed package job -> runtime skill, prompt, and command resources appear and invoke through the selected session` in a real browser.
- Release readiness smoke is part of `npm run check` and verifies the product guardrails for health, thin server routing, plugin/package trust, internal prompt filtering, artifact replay, and app-local file operation renderers.

## Validation

Required from `apps/pi-agent-web` after code changes:

```bash
npm run check
```

Current coverage includes unit and integration tests for:

- project store and project routes
- workspace discovery, git status, diff, files
- session history, summaries, metadata, routes, daemon registry
- remote session reducer, optimistic prompt behavior, artifact replay
- workbench event store and event classification
- scoped workbench activity routes, including validated client-originated error audit persistence
- package catalog, jobs, installed resources, trust gate, timeout behavior
- plugin manifests, plugin action routes, trust gate
- extension UI request lifecycle
- health/readiness response shape, including degraded readiness issues
- production-style static asset resolution, missing-client fallback, and path traversal protection
- release readiness guardrails
- browser entry bundling
- real-browser project creation into workspace/session selection smoke
- real-browser session archive and restore lifecycle smoke
- real-browser session abort and stop runtime control smoke
- real-browser failed session control audit in the Workbench timeline
- server-side session lifecycle control audit persistence for abort, stop, archive, and restore
- real-browser New session and history hydration smoke
- real-browser web-ui model selector and scoped session model API smoke
- real-browser browser reload selected project/workspace/session/history/model restore smoke
- real-browser compact `write` tool preview without raw JSON fallback
- real-browser Workbench Overview workspace files and status counters
- real-browser Workbench Diff file list and patch rendering
- real-browser Workbench Terminal activity rendering from persisted workspace events
- real-browser Workbench Artifacts activity rendering from persisted workspace events
- real-browser extension UI request dialog and response smoke
- real-browser trusted plugin panel view and Workbench audit activity
- real-browser trusted plugin action confirmation and Workbench audit activity
- real-browser invalid plugin manifest diagnostics in the Action palette
- real-browser package details view through `GET /api/packages/:name`
- real-browser package catalog result range metadata
- real-browser package catalog previous/next pagination
- real-browser package detail clearing during catalog pagination
- real-browser package catalog, trust confirmation, install job, and runtime skill resource smoke
- real-browser runtime skill, prompt, and command invocation from the Action palette
- real-browser runtime-only extension resources do not expose prompt Use actions
- real-browser disabled runtime resource guard in the Action palette
- real-browser package job cancellation with stale-resource notice
- real-browser package mutation failure audit in the Workbench timeline
- real-browser privileged extension install trust prompt dismissal smoke
- real-browser installed package disable, enable, update, and remove management smoke
- interrupted runtime restart recovery audit
- interrupted prompt resume route
- browser-visible interrupted prompt resume action

## Manual Release Checks

Before a public beta release, manually verify:

- Open development client at `http://127.0.0.1:8505/` with API server on `8504`.
- Add a project, discover a workspace, create a session, and send a prompt.
- Confirm the user prompt appears immediately in the selected session.
- Confirm streaming assistant output renders through `packages/web-ui`.
- Create or edit a file and verify chat shows compact `write`/`edit` previews.
- Open Workbench Timeline, Diff, Terminal, Artifacts, Actions, and Packages panels.
- Install a low-risk package with trust confirmation, then reload runtime resources.
- Attempt a privileged extension install and confirm the trust prompt is explicit. This is also covered by browser E2E.
- Run a trusted plugin action and confirm it requires user confirmation.
- Refresh the browser and confirm selected project/workspace/session/model restore. This is also covered by browser E2E.
- Visit `http://127.0.0.1:8504/` without built client assets and confirm it shows the development hint.

## Remaining Blockers

These are not solved by the current automated suite:

- Package catalog still depends on `pi.dev/packages` HTML because no stable public catalog API is wired here; parsing now prefers card metadata and official range text with stale-cache fallback and explicit stale metadata, but a future official API should replace HTML parsing when available.
- Package job cancellation terminates the app-local package action worker. Package manager side effects that were already durably committed before process termination may remain, so the UI marks installed-resource state stale until the user reloads package resources.
- Third-party executable/custom UI panels are intentionally out of scope for beta until a stricter sandbox is designed.
- Server restart preserves session metadata and JSONL history, stale in-flight sessions are marked errored, and the last accepted prompt can be requeued; exact mid-token runtime continuation across process death is still not supported.
