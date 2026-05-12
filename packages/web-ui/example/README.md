# Pi Web UI - Example

This is a minimal example showing how to use `@earendil-works/pi-web-ui` in a web application.

## Quick Start

From the monorepo root:

```bash
npm install
cd packages/web-ui/example
cp .env.example .env
# set DIFY_API_KEY in .env
npm run dev
```

Open the Vite URL printed in the terminal (typically `http://localhost:5173`).

Optional BFF smoke test (with dev server already running):

```bash
npm run e2e:bff
```

## Setup

```bash
npm install
```

## Development

The example targets a **Dify** chatflow via a small **local BFF** (`server/index.ts`). Put secrets in this folder’s **`.env`** (copy from `.env.example`; the BFF loads it via `dotenv/config`). Alternatively export vars in your shell, then:

```bash
npm run dev
```

This starts the BFF on port `3001` and Vite on the default dev port. Open the URL printed by Vite (typically [http://localhost:5173](http://localhost:5173)).

If **curl** to `127.0.0.1:3001` returns `502` while the UI works, your environment may route localhost through `HTTP_PROXY`. Use `NO_PROXY=127.0.0.1,localhost` for curl, or run `npm run e2e:bff` (Node fetch honors `NO_PROXY`).

### Automated smoke test

With the BFF already listening:

```bash
cd packages/web-ui/example && npm run e2e:bff
```

**Without `.env`**, export in your shell:

```bash
DIFY_API_KEY=your-app-key npm run dev
```

The browser calls `/api/*` only; Vite proxies that to the BFF. The Dify Service API key never ships to the client.

## What's Included

This example demonstrates:

- **ChatPanel** - The main chat interface component
- **System Prompt** - Custom configuration for the AI assistant
- **Tools** - JavaScript REPL and artifacts tool
- **Dify BFF** - SSE filtering, workflow/node progress forwarding, bounded `agent_thought -> thought_delta`, soft timeout hint, optional `/messages` fallback
- **Progress/Thinking UX** - Narrative progress bullets while running, then buffered technical audit table flush at completion

## Progress and Thinking Behavior

The example intentionally separates two layers of visibility:

- **Narrative progress (default readability)**  
  During streaming, `node_running` events are rendered as short, user-readable bullets (for example: retrieval, denoising, branch selection).
- **Technical audit trail (post-run traceability)**  
  `node_finished` rows are buffered in memory and flushed once at workflow completion (`workflow_finished` / `message_end` / stream end).  
  This avoids interleaving bullets and table rows in append-only thinking output.

Current heading and copy style:

- Heading: `## Progress`
- Running lines: English per-node semantic mapping (with fallback `Running "<step>"`)
- Completion footer: includes workflow completion status and keeps wall-clock timing output

## Configuration

### Dify BFF

| Variable | Required | Description |
|----------|----------|-------------|
| `DIFY_API_KEY` | Yes | Dify app Service API key (server only) |
| `DIFY_BASE_URL` | No | Default `http://156.224.28.114/v1` |
| `PORT` | No | BFF listen port, default `3001` |
| `DIFY_FORWARD_AGENT_THOUGHT` | No | Forward `agent_thought` as `thought_delta` (`1`/unset = on, `0`/`false` = off) |

Frontend base path: `VITE_BFF_URL` (default `/api`).

## Project Structure

```
example/
├── server/
│   └── index.ts      # Dify BFF (SSE filter, API key)
├── src/
│   ├── main.ts       # Main application entry point
│   ├── dify.ts       # Dify stream adapter (/api via Vite proxy)
│   └── app.css       # Tailwind CSS configuration
├── index.html        # HTML entry point
├── package.json      # Dependencies
├── vite.config.ts    # Vite configuration
└── tsconfig.json     # TypeScript configuration
```

## Learn More

- [Pi Web UI Documentation](../README.md)
- [Pi AI Documentation](../../ai/README.md)
- [Mini Lit Documentation](https://github.com/badlogic/mini-lit)
