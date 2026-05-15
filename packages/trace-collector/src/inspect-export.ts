import { writeFile } from "node:fs/promises";
import type { Pool } from "pg";

function print(rows: unknown[]): void {
	process.stdout.write(`${JSON.stringify(rows, null, 2)}\n`);
}

export async function inspectData(
	pool: Pool,
	target: "threads" | "steps" | "memories" | "events" | "outcomes" | "toolcalls" | "memoryaccesses",
	threadId?: string,
	limit = 20,
): Promise<void> {
	if (target === "threads") {
		const rows = (await pool.query("select * from threads order by started_at desc limit $1", [limit])).rows;
		print(rows);
		return;
	}
	if (target === "outcomes") {
		const rows = threadId
			? (await pool.query("select * from outcomes where thread_id=$1", [threadId])).rows
			: (await pool.query("select * from outcomes order by updated_at desc limit $1", [limit])).rows;
		print(rows);
		return;
	}
	if (target === "toolcalls") {
		const rows = threadId
			? (
					await pool.query("select * from tool_calls where thread_id=$1 order by started_at asc limit $2", [
						threadId,
						limit,
					])
				).rows
			: (await pool.query("select * from tool_calls order by started_at desc limit $1", [limit])).rows;
		print(rows);
		return;
	}
	if (target === "memoryaccesses") {
		const rows = threadId
			? (
					await pool.query("select * from memory_accesses where thread_id=$1 order by created_at asc limit $2", [
						threadId,
						limit,
					])
				).rows
			: (await pool.query("select * from memory_accesses order by created_at desc limit $1", [limit])).rows;
		print(rows);
		return;
	}
	if (!threadId) {
		throw new Error(`--thread is required for inspect ${target}`);
	}
	if (target === "steps") {
		const rows = (
			await pool.query("select * from steps where thread_id=$1 order by step_index asc limit $2", [threadId, limit])
		).rows;
		print(rows);
		return;
	}
	if (target === "memories") {
		const rows = (
			await pool.query("select * from memories where thread_id=$1 order by created_at desc limit $2", [
				threadId,
				limit,
			])
		).rows;
		print(rows);
		return;
	}
	const rows = (
		await pool.query("select * from raw_events where thread_id=$1 order by seq asc limit $2", [threadId, limit])
	).rows;
	print(rows);
}

function toJsonl(rows: unknown[]): string {
	return rows.map((r) => JSON.stringify(r)).join("\n");
}

function escapeHtml(value: string): string {
	return value
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");
}

function prettyJson(value: unknown): string {
	return escapeHtml(JSON.stringify(value, null, 2));
}

function summarizeText(value: unknown, max = 220): string {
	if (value == null) return "";
	const text = typeof value === "string" ? value : JSON.stringify(value);
	return text.length > max ? `${text.slice(0, max)}...` : text;
}

export async function exportHtml(pool: Pool, outputPath: string, threadId?: string): Promise<void> {
	let resolvedThreadId = threadId;
	if (!resolvedThreadId) {
		const latest = (await pool.query<{ id: string }>("select id from threads order by started_at desc limit 1"))
			.rows[0];
		if (!latest) throw new Error("No threads found to export");
		resolvedThreadId = latest.id;
	}

	const thread = (await pool.query("select * from threads where id=$1", [resolvedThreadId])).rows[0];
	if (!thread) throw new Error(`Thread not found: ${resolvedThreadId}`);

	const outcome = (await pool.query("select * from outcomes where thread_id=$1", [resolvedThreadId])).rows[0] ?? null;
	const steps = (
		await pool.query("select * from steps where thread_id=$1 order by step_index asc", [resolvedThreadId])
	).rows;
	const memories = (
		await pool.query("select * from memories where thread_id=$1 order by created_at desc", [resolvedThreadId])
	).rows;
	const events = (
		await pool.query("select * from raw_events where thread_id=$1 order by seq asc limit 200", [resolvedThreadId])
	).rows;

	const stepCards = steps
		.map(
			(step) => `
        <section class="card">
          <div class="step-head">
            <div>
              <div class="eyebrow">Step ${escapeHtml(String(step.step_index))}</div>
              <h3>${escapeHtml(String(step.action_type))} / ${escapeHtml(String(step.action_name))}</h3>
            </div>
            <span class="pill">${escapeHtml(String(step.status))}</span>
          </div>
          <details open>
            <summary>Observation</summary>
            <pre>${prettyJson(step.observation)}</pre>
          </details>
          <details>
            <summary>Result</summary>
            <pre>${prettyJson(step.result)}</pre>
          </details>
          <details>
            <summary>Verification</summary>
            <pre>${prettyJson(step.verification)}</pre>
          </details>
        </section>`,
		)
		.join("\n");

	const memoryCards = memories.length
		? memories
				.map(
					(memory) => `
          <section class="card compact">
            <div class="step-head">
              <div>
                <div class="eyebrow">${escapeHtml(String(memory.memory_type))}</div>
                <h3>${escapeHtml(String(memory.scope))}</h3>
              </div>
              <span class="pill">${memory.memory_inferred ? "inferred" : "observed"}</span>
            </div>
            <pre>${prettyJson({
					content_summary: memory.content_summary,
					content_raw: summarizeText(memory.content_raw, 600),
				})}</pre>
          </section>`,
				)
				.join("\n")
		: `<section class="card compact"><p>No memories for this thread.</p></section>`;

	const eventRows = events
		.map(
			(event) => `
        <tr>
          <td>${escapeHtml(String(event.seq))}</td>
          <td>${escapeHtml(String(event.event_type))}</td>
          <td>${escapeHtml(String(event.created_at))}</td>
          <td><code>${escapeHtml(summarizeText(event.payload, 320))}</code></td>
        </tr>`,
		)
		.join("\n");

	const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Trace report ${escapeHtml(String(resolvedThreadId))}</title>
  <style>
    :root {
      --bg: #0b1020;
      --panel: #121933;
      --panel-2: #18213f;
      --text: #edf2ff;
      --muted: #9fb0d9;
      --line: #2a3767;
      --accent: #77e0c6;
      --warning: #ffd479;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: radial-gradient(circle at top, #16224a 0%, var(--bg) 52%);
      color: var(--text);
    }
    .wrap {
      max-width: 1280px;
      margin: 0 auto;
      padding: 32px 20px 72px;
    }
    .hero {
      display: grid;
      gap: 18px;
      margin-bottom: 28px;
    }
    .hero h1 {
      margin: 0;
      font-size: 28px;
      line-height: 1.15;
    }
    .sub {
      color: var(--muted);
      max-width: 960px;
    }
    .grid {
      display: grid;
      grid-template-columns: 1.2fr 0.8fr;
      gap: 18px;
      margin-bottom: 20px;
    }
    .card {
      background: linear-gradient(180deg, rgba(255,255,255,0.04), rgba(255,255,255,0.02));
      border: 1px solid var(--line);
      border-radius: 16px;
      padding: 18px;
      box-shadow: 0 14px 40px rgba(0,0,0,0.22);
    }
    .compact { padding: 14px; }
    .eyebrow {
      color: var(--accent);
      text-transform: uppercase;
      letter-spacing: 0.08em;
      font-size: 12px;
      margin-bottom: 6px;
    }
    .step-head {
      display: flex;
      justify-content: space-between;
      gap: 12px;
      align-items: flex-start;
      margin-bottom: 12px;
    }
    .step-head h3, .card h2 {
      margin: 0;
      font-size: 18px;
    }
    .pill {
      border: 1px solid var(--line);
      color: var(--warning);
      border-radius: 999px;
      padding: 5px 10px;
      font-size: 12px;
      white-space: nowrap;
    }
    .stats {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 12px;
      margin-bottom: 20px;
    }
    .stat {
      background: var(--panel);
      border: 1px solid var(--line);
      border-radius: 14px;
      padding: 14px;
    }
    .stat strong {
      display: block;
      font-size: 22px;
      margin-top: 6px;
    }
    details {
      margin-top: 10px;
      border-top: 1px solid rgba(255,255,255,0.08);
      padding-top: 10px;
    }
    summary {
      cursor: pointer;
      color: var(--muted);
    }
    pre, code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    pre {
      margin: 10px 0 0;
      white-space: pre-wrap;
      word-break: break-word;
      background: rgba(0,0,0,0.22);
      border: 1px solid rgba(255,255,255,0.06);
      border-radius: 12px;
      padding: 12px;
      color: #d7e4ff;
    }
    table {
      width: 100%;
      border-collapse: collapse;
    }
    th, td {
      text-align: left;
      padding: 10px 8px;
      border-bottom: 1px solid rgba(255,255,255,0.08);
      vertical-align: top;
    }
    th { color: var(--muted); font-weight: 600; }
    .section-title {
      margin: 28px 0 12px;
      font-size: 20px;
    }
    @media (max-width: 900px) {
      .grid { grid-template-columns: 1fr; }
      .stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
  </style>
</head>
<body>
  <div class="wrap">
    <header class="hero">
      <div class="eyebrow">${escapeHtml(String(thread.source_agent))} / ${escapeHtml(String(thread.capture_mode))}</div>
      <h1>${escapeHtml(String(thread.title ?? thread.id))}</h1>
      <div class="sub">
        ${escapeHtml(String(thread.user_goal ?? "No explicit goal captured"))}
      </div>
    </header>

    <section class="stats">
      <div class="stat"><span>Thread ID</span><strong>${escapeHtml(String(thread.id))}</strong></div>
      <div class="stat"><span>Steps</span><strong>${steps.length}</strong></div>
      <div class="stat"><span>Memories</span><strong>${memories.length}</strong></div>
      <div class="stat"><span>Events shown</span><strong>${events.length}</strong></div>
    </section>

    <section class="grid">
      <section class="card">
        <h2>Thread metadata</h2>
        <pre>${prettyJson(thread)}</pre>
      </section>
      <section class="card">
        <h2>Outcome</h2>
        <pre>${prettyJson(outcome ?? { message: "No outcome recorded" })}</pre>
      </section>
    </section>

    <h2 class="section-title">Canonical steps</h2>
    ${stepCards || `<section class="card"><p>No steps for this thread.</p></section>`}

    <h2 class="section-title">Memories</h2>
    ${memoryCards}

    <h2 class="section-title">Raw event sample</h2>
    <section class="card">
      <table>
        <thead>
          <tr><th>Seq</th><th>Type</th><th>Created</th><th>Payload summary</th></tr>
        </thead>
        <tbody>
          ${eventRows}
        </tbody>
      </table>
    </section>
  </div>
</body>
</html>`;

	await writeFile(outputPath, html, "utf8");
	process.stdout.write(`Exported HTML report to ${outputPath}\n`);
}

export async function exportData(
	pool: Pool,
	target: "trace" | "steps" | "memory" | "html" | "bundle",
	outputPath: string,
	threadId?: string,
): Promise<void> {
	if (target === "html") {
		await exportHtml(pool, outputPath, threadId);
		return;
	}
	if (target === "bundle") {
		if (!threadId) throw new Error("--thread is required for export bundle");
		const [thread, outcome, steps, memories, memoryAccesses, toolCalls, rawEvents] = await Promise.all([
			pool.query("select * from threads where id=$1", [threadId]).then((r) => r.rows[0] ?? null),
			pool.query("select * from outcomes where thread_id=$1", [threadId]).then((r) => r.rows[0] ?? null),
			pool.query("select * from steps where thread_id=$1 order by step_index asc", [threadId]).then((r) => r.rows),
			pool
				.query("select * from memories where thread_id=$1 order by created_at asc", [threadId])
				.then((r) => r.rows),
			pool
				.query("select * from memory_accesses where thread_id=$1 order by created_at asc", [threadId])
				.then((r) => r.rows),
			pool
				.query("select * from tool_calls where thread_id=$1 order by started_at asc", [threadId])
				.then((r) => r.rows),
			pool.query("select * from raw_events where thread_id=$1 order by seq asc", [threadId]).then((r) => r.rows),
		]);
		const bundle = {
			thread,
			outcome,
			steps,
			memories,
			memory_accesses: memoryAccesses,
			tool_calls: toolCalls,
			raw_events: rawEvents,
		};
		await writeFile(outputPath, `${JSON.stringify(bundle, null, 2)}\n`, "utf8");
		process.stdout.write(`Exported bundle to ${outputPath}\n`);
		return;
	}
	let rows: unknown[] = [];
	if (target === "trace") {
		rows = threadId
			? (await pool.query("select * from raw_events where thread_id=$1 order by seq asc", [threadId])).rows
			: (await pool.query("select * from raw_events order by created_at asc")).rows;
	}
	if (target === "steps") {
		rows = threadId
			? (await pool.query("select * from steps where thread_id=$1 order by step_index asc", [threadId])).rows
			: (await pool.query("select * from steps order by created_at asc")).rows;
	}
	if (target === "memory") {
		rows = threadId
			? (await pool.query("select * from memories where thread_id=$1 order by created_at asc", [threadId])).rows
			: (await pool.query("select * from memories order by created_at asc")).rows;
	}
	await writeFile(outputPath, toJsonl(rows), "utf8");
	process.stdout.write(`Exported ${rows.length} rows to ${outputPath}\n`);
}
