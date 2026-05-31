# Pi Agent Web Control Plane

Pi Agent Web is the browser control plane for Pi Coding Agent sessions.

`packages/web-ui` owns the agent interaction surface: chat composition, message list, streaming assistant text, model/thinking selectors, tool rendering, artifacts, and console-style output.

`apps/pi-agent-web` owns the product shell and runtime control plane: Project -> Workspace -> Session navigation, the HTTP/WebSocket bridge, sessiond lifecycle, JSONL history hydration, workspace files/git/diff data, activity timeline, package marketplace, and trusted extension actions.

## Boundary

- Main chat must render through `agent-interface` or `ChatPanel`.
- Raw daemon events must stay out of the main chat. `RemotePiAgentSession` converts runtime history and WebSocket events into the `AgentState` / `AgentEvent` shape used by `packages/web-ui`.
- Workbench panels may show normalized runtime, terminal, file, package, and error events.
- Browser code must not execute third-party Pi packages. Package installation and runtime reloads are server/sessiond responsibilities.

## Package Market

Pi packages are official Pi resources published through npm, git, or local paths. They can contribute extensions, skills, prompts, and themes. Extension packages are privileged because they can run code inside the Pi runtime.

Pi Agent Web treats package actions as trusted operations:

- Catalog browsing is read-only.
- Installation uses server-side `pi install`.
- Project scope maps to `.pi/settings.json`; global scope maps to `~/.pi/agent/settings.json`.
- Extension installs require explicit confirmation in the browser before the server executes anything.

## Release Closure Tasks

Professional task name: Pi Agent Web production closure.

Task type: full-stack AI agent control-plane hardening.

Business goal: make Pi Agent Web usable as a normal browser product for Pi Coding Agent sessions, while keeping `packages/web-ui` as the stable interaction UI and `packages/coding-agent` as the execution runtime.

Time assumptions:

- Phase: MVP to beta hardening.
- Depth: close the highest-risk end-to-end gaps first.
- Freshness: package catalog and extension behavior must be checked against current Pi package docs before release-facing changes.
- Cadence: each task should have a focused implementation, targeted tests, then `npm run check` from `apps/pi-agent-web`.

Atomic task ledger:

1. Session ownership: prevent stale hydrate requests, wrong-session prompts, and stale status in the product chrome.
2. Durable session metadata: persist Web-selected model/runtime metadata outside daemon memory, and hydrate it through `/api/sessions/:id/history`.
3. Event boundary: convert daemon/runtime events into typed Agent events for chat and typed Workbench events for Timeline/Terminal/Artifacts.
4. Tool rendering: mirror Pi native `write`/`edit` presentation through app-local renderers so main chat never dumps large JSON payloads.
5. Artifacts bridge: keep artifacts in the `packages/web-ui` Agent/tool/artifact state model, including reload and reconnect behavior.
6. Package market: catalog browsing, trust confirmation, server-side install jobs, enable/disable/update/remove, cache, and audit events.
7. Plugin actions: trusted manifest actions must route through server/sessiond, never browser-executed third-party code.
8. Workbench: compact Overview, Timeline, Diff, Terminal, Artifacts, Packages, and Actions surfaces backed by normalized server APIs.
9. Product run path: development uses Vite client plus API server; production-style server must either serve built assets or show an actionable setup page.
10. Regression coverage: add unit/integration coverage for reducers, stores, routes, package jobs, and browser-level coverage for session switching, optimistic prompt display, streaming, artifacts, and package install flows.

Acceptance criteria:

- Main chat is rendered by `packages/web-ui`; Pi Agent Web does not own custom chat bubbles, custom composers, or raw daemon cards.
- Browser refresh restores selected project/workspace/session and selected model.
- Sending a prompt displays the user message immediately in the selected session and cannot go to a previous session.
- `write` and `edit` tool calls show compact Pi-style previews, with full content available through Files/Diff/Artifacts.
- Package installs require explicit trust and execute only server-side.
- Timeline/Terminal/Artifacts are derived from normalized workbench events, not raw JSON leaked into chat.
- `npm run check` passes before considering a task done.
