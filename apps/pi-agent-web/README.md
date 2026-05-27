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

```bash
cd apps/pi-agent-web
npm run test
npm run check
npm run start
```

The server defaults to `http://127.0.0.1:8504`. The Vite client defaults to `http://127.0.0.1:8505` and proxies `/api` to the server.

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
	"panels": [{ "id": "workspace-info", "title": "Info", "placement": "workspace" }],
	"actions": [{ "id": "refresh", "title": "Refresh" }],
	"labels": [{ "id": "mcu", "title": "MCU" }]
}
```

The first version surfaces plugin metadata in the Workbench. Agent-side tools, commands, events, compaction hooks, and resource discovery continue to be supplied through the existing Pi extension system.
