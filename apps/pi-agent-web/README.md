# Pi Agent Web

Pi Agent Web is a browser control plane for Pi Agent sessions. It is intentionally separate from `packages/web-ui`, which remains the reusable component package and legacy demo surface.

## Architecture

Pi Agent Web follows a split control-plane shape:

```text
Browser UI
  -> HTTP/WebSocket server
  -> session daemon
  -> Pi Coding Agent SDK
```

- `Project`: a server-side folder added by the user.
- `Workspace`: a git worktree discovered from the project, or the project folder for non-git projects.
- `Session`: a Pi JSONL session running inside a workspace.

State stays small:

- Projects: `~/.pi-agent-web/projects.json`
- Workspaces: discovered from git worktrees
- Sessions: Pi's existing JSONL session storage
- Active runtimes and WebSocket subscribers: session daemon memory

## Commands

Development mode uses two processes:

```bash
cd apps/pi-agent-web
npm run dev:server
npm run dev:client
```

The server runs at `http://127.0.0.1:8504`. The Vite client runs at `http://127.0.0.1:8505` and proxies `/api` to the server. Open the Vite client URL during development.

Health check:

```bash
curl http://127.0.0.1:8504/api/health
```

The health response reports non-sensitive readiness counters for models, active runtimes, and package jobs. It returns `status: "degraded"` with actionable `issues` when the control plane is reachable but not fully ready, such as when no configured model is available.

Production-style serving uses the server to serve the built client artifact:

```bash
cd apps/pi-agent-web
npm run build
npm run start
```

The built client is written to `dist/client`. If that artifact is missing, `GET /` on the server shows a development hint instead of a bare 404.

Verification commands:

```bash
cd apps/pi-agent-web
npm run check
```

`npm run check` is the release gate. It runs formatting/lint checks, TypeScript, Vitest, browser contract smoke, browser E2E smoke, and release readiness smoke. Use the narrower `check:*` scripts only when iterating on a specific failure.

## Environment

- `PI_AGENT_WEB_DATA_DIR`: defaults to `~/.pi-agent-web`
- `PI_AGENT_WEB_PROJECTS_FILE`: defaults to `$PI_AGENT_WEB_DATA_DIR/projects.json`
- `PI_AGENT_WEB_PORT` or `PORT`: defaults to `8504`
- `PI_AGENT_WEB_HOST`: defaults to `127.0.0.1`

## Plugin Slots

Agent extensions remain Pi extensions. Pi Agent Web does not create a separate agent plugin runtime.

The Web layer exposes trusted UI slots through local plugin manifests under `$PI_AGENT_WEB_DATA_DIR/plugins/<plugin-id>/manifest.json`:

```json
{
	"id": "info",
	"name": "Info",
	"apiVersion": 1,
	"panels": [
		{
			"id": "workspace-info",
			"title": "Info",
			"placement": "workspace",
			"trustLevel": "trusted",
			"permissions": ["readWorkspace"],
			"rendering": "manifest",
			"description": "Shows trusted workspace context supplied by the local plugin manifest.",
			"links": [{ "label": "Docs", "url": "https://example.com/pi-agent-web-plugin" }]
		}
	],
	"actions": [
		{
			"id": "refresh",
			"title": "Refresh",
			"placement": "session",
			"trustLevel": "trusted",
			"permissions": ["readSession", "runSessionPrompt"],
			"prompt": "Refresh the session context and summarize current workspace state."
		}
	],
	"labels": [{ "id": "mcu", "title": "MCU" }]
}
```

Trusted plugin actions are routed through the server and session daemon. Plugin panels and actions must declare explicit permissions so the Workbench can show the trust surface before execution. Web plugin panels are declarative `manifest` panels only; browser code never executes third-party package or plugin code directly. The browser asks for explicit confirmation before sending `trustAccepted: true`. Agent-side tools, commands, events, compaction hooks, and resource discovery continue to be supplied through the existing Pi extension system.

## Release Readiness

See [docs/release-readiness.md](docs/release-readiness.md) for the current beta readiness checklist, validation commands, and remaining release blockers.
