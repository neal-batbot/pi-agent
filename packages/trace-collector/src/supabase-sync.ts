import type { Dirent } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Pool } from "pg";
import { readSqliteJson } from "./codex-sqlite.js";
import {
	insertSupabaseMessages,
	upsertSupabaseEvent,
	upsertSupabaseSession,
	upsertSupabaseToolCall,
	upsertSupabaseTurns,
} from "./supabase-db.js";
import {
	asRecord,
	buildSupabaseSessionRow,
	buildSupabaseTurnRows,
	type JsonRecord,
	mapCodexLineToSupabaseEvent,
	normalizeCodexTimestamp,
	type ParsedCodexLine,
	safeParseJsonLine,
	turnIdFromContextPayload,
} from "./supabase-mapping.js";

interface SyncSummary {
	sessionsSeen: number;
	sessionsImported: number;
	eventsImported: number;
}

async function walk(dir: string, acc: string[] = []): Promise<string[]> {
	let entries: Dirent[];
	try {
		entries = await readdir(dir, { withFileTypes: true });
	} catch {
		return acc;
	}
	for (const entry of entries) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) {
			await walk(full, acc);
		} else if (entry.isFile()) {
			acc.push(full);
		}
	}
	return acc;
}

function sessionIdFromRolloutPath(path: string): string | null {
	const name = path.split("/").pop() ?? "";
	const marker = "rollout-";
	const idx = name.indexOf(marker);
	if (idx < 0) return null;
	const suffix = name.slice(idx + marker.length).replace(".jsonl", "");
	const parts = suffix.split("-");
	const maybeId = parts.slice(-5).join("-");
	return maybeId.length >= 24 ? maybeId : null;
}

function sessionIdFromLines(lines: ParsedCodexLine[], sourcePath: string): string | null {
	const meta = lines.find((line) => line.type === "session_meta");
	const metaId = typeof meta?.payload.id === "string" ? meta.payload.id : null;
	return metaId ?? sessionIdFromRolloutPath(sourcePath);
}

function parsedLine(rawLine: JsonRecord): ParsedCodexLine {
	return {
		timestamp: normalizeCodexTimestamp(rawLine.timestamp),
		type: typeof rawLine.type === "string" ? rawLine.type : "unknown",
		payload: asRecord(rawLine.payload),
		rawLine,
	};
}

function syntheticLine(type: string, payload: JsonRecord, timestamp: unknown): ParsedCodexLine {
	return parsedLine({
		timestamp: normalizeCodexTimestamp(timestamp),
		type,
		payload,
	});
}

async function syncSessionLines(
	pool: Pool,
	sessionId: string,
	lines: ParsedCodexLine[],
	sourcePath: string | null,
	firstSeq = 1,
	rawJsonl?: string | null,
): Promise<number> {
	if (lines.length === 0) return 0;
	const session = buildSupabaseSessionRow({
		sessionId,
		lines,
		eventCount: lines.length,
		sourcePath,
		rawJsonl,
	});
	await upsertSupabaseSession(pool, session);
	await upsertSupabaseTurns(pool, buildSupabaseTurnRows(sessionId, lines));

	let currentTurnId: string | null = null;
	let seq = firstSeq;
	for (const line of lines) {
		if (line.type === "turn_context") currentTurnId = turnIdFromContextPayload(line.payload) ?? currentTurnId;
		const mapped = mapCodexLineToSupabaseEvent(line, sessionId, seq++, currentTurnId);
		const eventId = await upsertSupabaseEvent(pool, mapped.event);
		await insertSupabaseMessages(pool, eventId, mapped.messages);
		if (mapped.toolCall) {
			await upsertSupabaseToolCall(pool, eventId, mapped.toolCall);
		}
	}

	return lines.length;
}

async function readJsonlLines(path: string): Promise<{ lines: ParsedCodexLine[]; rawJsonl: string }> {
	const raw = await readFile(path, "utf8");
	return {
		rawJsonl: raw,
		lines: raw
			.split("\n")
			.map((line) => line.trim())
			.filter(Boolean)
			.map(safeParseJsonLine)
			.filter((line): line is ParsedCodexLine => Boolean(line)),
	};
}

async function syncCodexJsonl(pool: Pool, since?: Date): Promise<SyncSummary> {
	const sessionsRoot = join(homedir(), ".codex", "sessions");
	const files = (await walk(sessionsRoot)).filter((file) => file.endsWith(".jsonl") && file.includes("/rollout-"));
	const summary: SyncSummary = { sessionsSeen: 0, sessionsImported: 0, eventsImported: 0 };

	for (const file of files) {
		const st = await stat(file);
		if (since && st.mtime < since) continue;
		summary.sessionsSeen++;
		const { lines, rawJsonl } = await readJsonlLines(file);
		const sessionId = sessionIdFromLines(lines, file);
		if (!sessionId || lines.length === 0) continue;
		summary.eventsImported += await syncSessionLines(pool, sessionId, lines, file, 1, rawJsonl);
		summary.sessionsImported++;
	}

	return summary;
}

function sqliteSessionMeta(row: JsonRecord): ParsedCodexLine {
	return syntheticLine(
		"session_meta",
		{
			id: String(row.id ?? ""),
			timestamp: row.created_at ?? row.updated_at,
			cwd: row.cwd ?? null,
			source: "codex_state_sqlite",
			thread_source: "local",
			git_branch: row.git_branch ?? null,
			git_sha: row.git_sha ?? null,
		},
		row.created_at ?? row.updated_at,
	);
}

async function syncCodexLocalEvents(pool: Pool): Promise<SyncSummary> {
	const codexRoot = join(homedir(), ".codex");
	const stateDb = join(codexRoot, "state_5.sqlite");
	const logDb = join(codexRoot, "logs_2.sqlite");
	const summary: SyncSummary = { sessionsSeen: 0, sessionsImported: 0, eventsImported: 0 };
	const sessions = new Map<string, ParsedCodexLine[]>();

	const threadRows = await readSqliteJson(
		stateDb,
		"select id, title, cwd, git_branch, git_sha, created_at, updated_at, memory_mode from threads",
	);
	for (const row of threadRows) {
		const sessionId = String(row.id ?? "");
		if (!sessionId) continue;
		sessions.set(sessionId, [sqliteSessionMeta(row)]);
	}

	const append = (sessionId: string, line: ParsedCodexLine): void => {
		if (!sessions.has(sessionId)) {
			sessions.set(sessionId, [
				syntheticLine("session_meta", { id: sessionId, source: "codex_state_sqlite" }, line.timestamp),
			]);
		}
		sessions.get(sessionId)?.push(line);
	};

	const goals = await readSqliteJson(
		stateDb,
		"select thread_id, goal_id, objective, status, token_budget, tokens_used, time_used_seconds from thread_goals",
	);
	for (const goal of goals) {
		const sessionId = String(goal.thread_id ?? "");
		if (!sessionId) continue;
		append(
			sessionId,
			syntheticLine(
				"codex_thread_goal",
				{ type: "thread_goal", source: "codex_state_sqlite", data: goal },
				goal.created_at,
			),
		);
	}

	const dynamicTools = await readSqliteJson(
		stateDb,
		"select thread_id, position, name, description, input_schema, defer_loading, namespace from thread_dynamic_tools",
	);
	for (const tool of dynamicTools) {
		const sessionId = String(tool.thread_id ?? "");
		if (!sessionId) continue;
		append(
			sessionId,
			syntheticLine(
				"codex_thread_dynamic_tool",
				{ type: "thread_dynamic_tool", source: "codex_state_sqlite", data: tool },
				tool.created_at,
			),
		);
	}

	const spawnEdges = await readSqliteJson(
		stateDb,
		"select parent_thread_id, child_thread_id, status from thread_spawn_edges",
	);
	for (const edge of spawnEdges) {
		const sessionId = String(edge.parent_thread_id ?? edge.child_thread_id ?? "");
		if (!sessionId) continue;
		append(
			sessionId,
			syntheticLine(
				"codex_thread_spawn_edge",
				{ type: "thread_spawn_edge", source: "codex_state_sqlite", data: edge },
				edge.created_at,
			),
		);
	}

	const logs = await readSqliteJson(logDb, "select ts, level, target, feedback_log_body, thread_id from logs");
	for (const log of logs) {
		const sessionId = String(log.thread_id ?? "");
		if (!sessionId) continue;
		append(
			sessionId,
			syntheticLine("codex_log", { type: "codex_log", source: "codex_logs_sqlite", data: log }, log.ts),
		);
	}

	for (const [sessionId, lines] of sessions) {
		summary.sessionsSeen++;
		summary.eventsImported += await syncSessionLines(pool, sessionId, lines, "codex_sqlite", 1_000_000);
		summary.sessionsImported++;
	}

	return summary;
}

export async function syncCodexToSupabase(pool: Pool, since?: Date): Promise<SyncSummary> {
	const jsonl = await syncCodexJsonl(pool, since);
	const local = await syncCodexLocalEvents(pool);
	return {
		sessionsSeen: jsonl.sessionsSeen + local.sessionsSeen,
		sessionsImported: jsonl.sessionsImported + local.sessionsImported,
		eventsImported: jsonl.eventsImported + local.eventsImported,
	};
}
