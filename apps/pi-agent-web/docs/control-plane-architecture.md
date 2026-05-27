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
