import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import type {
	SupabaseEventRow,
	SupabaseMessageRow,
	SupabaseSessionRow,
	SupabaseToolCallRow,
	SupabaseTurnRow,
} from "./supabase-mapping.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const supabaseSchemaPath = join(__dirname, "../sql/supabase-agent-trace.sql");

function requireSupabaseConnectionString(): string {
	const connectionString = process.env.TRACE_COLLECTOR_SUPABASE_DATABASE_URL;
	if (!connectionString) {
		throw new Error("TRACE_COLLECTOR_SUPABASE_DATABASE_URL is required for trace-collector supabase commands");
	}
	return connectionString;
}

export function createSupabasePool(): Pool {
	return new Pool({ connectionString: requireSupabaseConnectionString() });
}

export async function initSupabaseSchema(pool: Pool): Promise<void> {
	const schema = await readFile(supabaseSchemaPath, "utf8");
	await pool.query(schema);
}

export async function upsertSupabaseSession(pool: Pool, row: SupabaseSessionRow): Promise<void> {
	await pool.query(
		`insert into agent_trace.sessions (
      id, source_agent, capture_mode, title, user_goal, cwd, source, thread_source,
      originator, cli_version, model_provider, model, reasoning_effort, personality,
      git_sha, git_branch, git_origin_url, first_user_message, preview, status,
      raw_storage_bucket, raw_storage_path, raw_sha256, raw_byte_size,
      tokens_used, event_count, started_at, updated_at, completed_at, raw_meta
    ) values (
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30
    )
    on conflict (id) do update set
      source_agent=excluded.source_agent,
      capture_mode=excluded.capture_mode,
      title=coalesce(excluded.title, agent_trace.sessions.title),
      user_goal=coalesce(excluded.user_goal, agent_trace.sessions.user_goal),
      cwd=coalesce(excluded.cwd, agent_trace.sessions.cwd),
      source=coalesce(excluded.source, agent_trace.sessions.source),
      thread_source=coalesce(excluded.thread_source, agent_trace.sessions.thread_source),
      originator=coalesce(excluded.originator, agent_trace.sessions.originator),
      cli_version=coalesce(excluded.cli_version, agent_trace.sessions.cli_version),
      model_provider=coalesce(excluded.model_provider, agent_trace.sessions.model_provider),
      model=coalesce(excluded.model, agent_trace.sessions.model),
      reasoning_effort=coalesce(excluded.reasoning_effort, agent_trace.sessions.reasoning_effort),
      personality=coalesce(excluded.personality, agent_trace.sessions.personality),
      git_sha=coalesce(excluded.git_sha, agent_trace.sessions.git_sha),
      git_branch=coalesce(excluded.git_branch, agent_trace.sessions.git_branch),
      git_origin_url=coalesce(excluded.git_origin_url, agent_trace.sessions.git_origin_url),
      first_user_message=coalesce(excluded.first_user_message, agent_trace.sessions.first_user_message),
      preview=coalesce(excluded.preview, agent_trace.sessions.preview),
      status=excluded.status,
      raw_storage_bucket=coalesce(excluded.raw_storage_bucket, agent_trace.sessions.raw_storage_bucket),
      raw_storage_path=coalesce(excluded.raw_storage_path, agent_trace.sessions.raw_storage_path),
      raw_sha256=coalesce(excluded.raw_sha256, agent_trace.sessions.raw_sha256),
      raw_byte_size=coalesce(excluded.raw_byte_size, agent_trace.sessions.raw_byte_size),
      tokens_used=greatest(agent_trace.sessions.tokens_used, excluded.tokens_used),
      event_count=greatest(agent_trace.sessions.event_count, excluded.event_count),
      started_at=least(agent_trace.sessions.started_at, excluded.started_at),
      updated_at=greatest(agent_trace.sessions.updated_at, excluded.updated_at),
      completed_at=coalesce(excluded.completed_at, agent_trace.sessions.completed_at),
      raw_meta=agent_trace.sessions.raw_meta || excluded.raw_meta`,
		[
			row.id,
			row.sourceAgent,
			row.captureMode,
			row.title,
			row.userGoal,
			row.cwd,
			row.source,
			row.threadSource,
			row.originator,
			row.cliVersion,
			row.modelProvider,
			row.model,
			row.reasoningEffort,
			row.personality,
			row.gitSha,
			row.gitBranch,
			row.gitOriginUrl,
			row.firstUserMessage,
			row.preview,
			row.status,
			row.rawStorageBucket,
			row.rawStoragePath,
			row.rawSha256,
			row.rawByteSize,
			row.tokensUsed,
			row.eventCount,
			row.startedAt,
			row.updatedAt,
			row.completedAt,
			row.rawMeta,
		],
	);
}

export async function upsertSupabaseTurns(pool: Pool, rows: SupabaseTurnRow[]): Promise<void> {
	for (const row of rows) {
		await pool.query(
			`insert into agent_trace.turns (
        id, session_id, turn_id, seq, started_at, completed_at, cwd, model, effort, status, raw_context
      ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
      on conflict (session_id, turn_id) do update set
        seq=excluded.seq,
        started_at=least(agent_trace.turns.started_at, excluded.started_at),
        completed_at=greatest(
          coalesce(agent_trace.turns.completed_at, excluded.completed_at),
          coalesce(excluded.completed_at, agent_trace.turns.completed_at)
        ),
        cwd=coalesce(excluded.cwd, agent_trace.turns.cwd),
        model=coalesce(excluded.model, agent_trace.turns.model),
        effort=coalesce(excluded.effort, agent_trace.turns.effort),
        status=excluded.status,
        raw_context=agent_trace.turns.raw_context || excluded.raw_context`,
			[
				row.id,
				row.sessionId,
				row.turnId,
				row.seq,
				row.startedAt,
				row.completedAt,
				row.cwd,
				row.model,
				row.effort,
				row.status,
				row.rawContext,
			],
		);
	}
}

export async function upsertSupabaseEvent(pool: Pool, row: SupabaseEventRow): Promise<string> {
	const result = await pool.query<{ id: string }>(
		`insert into agent_trace.events (
      session_id, turn_id, seq, timestamp, event_type, payload_type, role, phase,
      call_id, tool_namespace, tool_name, status, content_text, arguments,
      output_text, token_usage, duration_ms, error, raw_payload, raw_line
    ) values (
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20
    )
    on conflict (session_id, seq) do update set
      turn_id=excluded.turn_id,
      timestamp=excluded.timestamp,
      event_type=excluded.event_type,
      payload_type=excluded.payload_type,
      role=excluded.role,
      phase=excluded.phase,
      call_id=excluded.call_id,
      tool_namespace=excluded.tool_namespace,
      tool_name=excluded.tool_name,
      status=excluded.status,
      content_text=excluded.content_text,
      arguments=excluded.arguments,
      output_text=excluded.output_text,
      token_usage=excluded.token_usage,
      duration_ms=excluded.duration_ms,
      error=excluded.error,
      raw_payload=excluded.raw_payload,
      raw_line=excluded.raw_line
    returning id`,
		[
			row.sessionId,
			row.turnId,
			row.seq,
			row.timestamp,
			row.eventType,
			row.payloadType,
			row.role,
			row.phase,
			row.callId,
			row.toolNamespace,
			row.toolName,
			row.status,
			row.contentText,
			row.arguments,
			row.outputText,
			row.tokenUsage,
			row.durationMs,
			row.error,
			row.rawPayload,
			row.rawLine,
		],
	);
	return result.rows[0]?.id ?? "";
}

export async function insertSupabaseMessages(
	pool: Pool,
	eventId: string,
	messages: SupabaseMessageRow[],
): Promise<void> {
	if (messages.length === 0) return;
	const existing = await pool.query("select 1 from agent_trace.messages where event_id=$1 limit 1", [eventId]);
	if (existing.rowCount) return;
	for (const message of messages) {
		await pool.query(
			`insert into agent_trace.messages (
        session_id, turn_id, event_id, seq, role, phase, content, metadata
      ) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
			[
				message.sessionId,
				message.turnId,
				eventId,
				message.seq,
				message.role,
				message.phase,
				message.content,
				message.metadata,
			],
		);
	}
}

export async function upsertSupabaseToolCall(pool: Pool, eventId: string, row: SupabaseToolCallRow): Promise<void> {
	await pool.query(
		`insert into agent_trace.tool_calls (
      session_id, turn_id, call_id, event_id, tool_type, namespace, name, arguments,
      output, exit_code, stdout, stderr, duration_ms, status, error, started_at, completed_at
    ) values (
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17
    )
    on conflict (session_id, call_id) do update set
      turn_id=coalesce(excluded.turn_id, agent_trace.tool_calls.turn_id),
      event_id=coalesce(excluded.event_id, agent_trace.tool_calls.event_id),
      tool_type=coalesce(excluded.tool_type, agent_trace.tool_calls.tool_type),
      namespace=coalesce(excluded.namespace, agent_trace.tool_calls.namespace),
      name=case
        when excluded.name = 'unknown' then agent_trace.tool_calls.name
        else excluded.name
      end,
      arguments=case
        when excluded.arguments = '{}'::jsonb then agent_trace.tool_calls.arguments
        else excluded.arguments
      end,
      output=coalesce(excluded.output, agent_trace.tool_calls.output),
      exit_code=coalesce(excluded.exit_code, agent_trace.tool_calls.exit_code),
      stdout=coalesce(excluded.stdout, agent_trace.tool_calls.stdout),
      stderr=coalesce(excluded.stderr, agent_trace.tool_calls.stderr),
      duration_ms=coalesce(excluded.duration_ms, agent_trace.tool_calls.duration_ms),
      status=coalesce(excluded.status, agent_trace.tool_calls.status),
      error=coalesce(excluded.error, agent_trace.tool_calls.error),
      started_at=coalesce(agent_trace.tool_calls.started_at, excluded.started_at),
      completed_at=coalesce(excluded.completed_at, agent_trace.tool_calls.completed_at)`,
		[
			row.sessionId,
			row.turnId,
			row.callId,
			eventId || null,
			row.toolType,
			row.namespace,
			row.name,
			row.arguments,
			row.output,
			row.exitCode,
			row.stdout,
			row.stderr,
			row.durationMs,
			row.status,
			row.error,
			row.startedAt,
			row.completedAt,
		],
	);
}

function print(rows: unknown[]): void {
	process.stdout.write(`${JSON.stringify(rows, null, 2)}\n`);
}

export async function inspectSupabaseData(
	pool: Pool,
	target: "sessions" | "events" | "training",
	limit: number,
): Promise<void> {
	if (target === "sessions") {
		print(
			(
				await pool.query(
					`select id, source_agent, capture_mode, title, cwd, model, event_count, started_at, updated_at
           from agent_trace.sessions
           order by updated_at desc, id desc
           limit $1`,
					[limit],
				)
			).rows,
		);
		return;
	}
	if (target === "events") {
		print(
			(
				await pool.query(
					`select session_id, turn_id, seq, timestamp, event_type, payload_type, role, tool_namespace, tool_name, call_id, content_text
           from agent_trace.events
           order by timestamp desc, session_id desc, seq desc
           limit $1`,
					[limit],
				)
			).rows,
		);
		return;
	}
	print(
		(
			await pool.query(
				`select id, session_id, turn_id, example_type, quality_score, split, created_at
         from agent_trace.training_examples
         order by created_at desc
         limit $1`,
				[limit],
			)
		).rows,
	);
}
