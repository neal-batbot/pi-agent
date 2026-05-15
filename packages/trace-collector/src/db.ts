import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import type { CaptureMode, MemoryAvailability, ThinkingAvailability } from "./types.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const schemaPath = join(__dirname, "../sql/schema.sql");

export function createPool(): Pool {
	const connectionString =
		process.env.TRACE_COLLECTOR_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/agent_trace";
	return new Pool({ connectionString });
}

export async function initSchema(pool: Pool): Promise<void> {
	const schema = await readFile(schemaPath, "utf8");
	await pool.query(schema);
}

export async function upsertThread(
	pool: Pool,
	row: {
		id: string;
		sourceAgent: string;
		captureMode: CaptureMode;
		title?: string | null;
		userGoal?: string | null;
		cwd?: string | null;
		gitBranch?: string | null;
		gitSha?: string | null;
		startedAt: string;
		endedAt?: string | null;
		thinkingAvailability: ThinkingAvailability;
		memoryAvailability: MemoryAvailability;
	},
): Promise<void> {
	await pool.query(
		`insert into threads (
      id, source_agent, capture_mode, title, user_goal, cwd, git_branch, git_sha,
      started_at, ended_at, thinking_available, memory_available
    ) values (
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12
    )
    on conflict (id) do update set
      source_agent=excluded.source_agent,
      capture_mode=excluded.capture_mode,
      title=excluded.title,
      user_goal=coalesce(excluded.user_goal, threads.user_goal),
      cwd=coalesce(excluded.cwd, threads.cwd),
      git_branch=coalesce(excluded.git_branch, threads.git_branch),
      git_sha=coalesce(excluded.git_sha, threads.git_sha),
      started_at=least(threads.started_at, excluded.started_at),
      ended_at=coalesce(excluded.ended_at, threads.ended_at),
      thinking_available=excluded.thinking_available,
      memory_available=excluded.memory_available,
      updated_at=now()`,
		[
			row.id,
			row.sourceAgent,
			row.captureMode,
			row.title ?? null,
			row.userGoal ?? null,
			row.cwd ?? null,
			row.gitBranch ?? null,
			row.gitSha ?? null,
			row.startedAt,
			row.endedAt ?? null,
			row.thinkingAvailability,
			row.memoryAvailability,
		],
	);
}

export async function insertRawEvent(
	pool: Pool,
	row: {
		id: string;
		threadId: string;
		seq: number;
		eventType: string;
		payload: unknown;
		createdAt: string;
	},
): Promise<void> {
	await pool.query(
		`insert into raw_events (id, thread_id, seq, event_type, payload, created_at)
     values ($1,$2,$3,$4,$5,$6)
     on conflict (thread_id, seq) do nothing`,
		[row.id, row.threadId, row.seq, row.eventType, row.payload, row.createdAt],
	);
}

export async function insertFileChange(
	pool: Pool,
	row: {
		id: string;
		threadId: string;
		stepId?: string | null;
		path: string;
		op: string;
		beforeHash?: string | null;
		afterHash?: string | null;
		patchText?: string | null;
	},
): Promise<void> {
	await pool.query(
		`insert into file_changes (id, thread_id, step_id, path, op, before_hash, after_hash, patch_text)
     values ($1,$2,$3,$4,$5,$6,$7,$8)
     on conflict (id) do nothing`,
		[
			row.id,
			row.threadId,
			row.stepId ?? null,
			row.path,
			row.op,
			row.beforeHash ?? null,
			row.afterHash ?? null,
			row.patchText ?? null,
		],
	);
}

export async function insertToolCall(
	pool: Pool,
	row: {
		id: string;
		threadId: string;
		stepId?: string | null;
		toolName: string;
		args?: unknown;
		startedAt: string;
		finishedAt?: string | null;
		exitCode?: number | null;
		isError?: boolean;
	},
): Promise<void> {
	await pool.query(
		`insert into tool_calls (id, thread_id, step_id, tool_name, args, started_at, finished_at, exit_code, is_error)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     on conflict (id) do nothing`,
		[
			row.id,
			row.threadId,
			row.stepId ?? null,
			row.toolName,
			row.args ?? {},
			row.startedAt,
			row.finishedAt ?? null,
			row.exitCode ?? null,
			row.isError ?? false,
		],
	);
}

export async function updateToolCallFinish(
	pool: Pool,
	row: {
		id: string;
		finishedAt?: string | null;
		exitCode?: number | null;
		isError?: boolean;
		resultSummary?: string | null;
	},
): Promise<void> {
	if (row.resultSummary == null) {
		await pool.query(
			`update tool_calls
       set finished_at = coalesce($2, finished_at),
           exit_code = coalesce($3, exit_code),
           is_error = $4
       where id = $1`,
			[row.id, row.finishedAt ?? null, row.exitCode ?? null, row.isError ?? false],
		);
		return;
	}

	await pool.query(
		`update tool_calls
     set finished_at = coalesce($2, finished_at),
         exit_code = coalesce($3, exit_code),
         is_error = $4,
         args = coalesce(args, '{}'::jsonb) || jsonb_build_object('result_summary', $5::text)
     where id = $1`,
		[row.id, row.finishedAt ?? null, row.exitCode ?? null, row.isError ?? false, row.resultSummary],
	);
}

export async function insertMemoryAccess(
	pool: Pool,
	row: {
		id: string;
		threadId: string;
		stepId?: string | null;
		memoryId?: string | null;
		accessType: "read" | "write" | "update" | "dismiss";
		reason?: string | null;
		usedInContext?: boolean;
		createdAt?: string;
	},
): Promise<void> {
	await pool.query(
		`insert into memory_accesses (id, thread_id, step_id, memory_id, access_type, reason, used_in_context, created_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8)
     on conflict (id) do nothing`,
		[
			row.id,
			row.threadId,
			row.stepId ?? null,
			row.memoryId ?? null,
			row.accessType,
			row.reason ?? null,
			row.usedInContext ?? false,
			row.createdAt ?? new Date().toISOString(),
		],
	);
}
