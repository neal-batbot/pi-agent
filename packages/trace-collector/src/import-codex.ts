import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Pool } from "pg";
import { readSqliteJson } from "./codex-sqlite.js";
import { insertRawEvent, upsertThread } from "./db.js";
import { makeId, nowIso, safeJsonParse } from "./utils.js";

async function walk(dir: string, acc: string[] = []): Promise<string[]> {
	const entries = await readdir(dir, { withFileTypes: true });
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

function extractThreadIdFromRolloutPath(path: string): string {
	const name = path.split("/").pop() ?? "";
	const marker = "rollout-";
	const idx = name.indexOf(marker);
	if (idx < 0) return makeId();
	const suffix = name.slice(idx + marker.length).replace(".jsonl", "");
	const parts = suffix.split("-");
	const maybeId = parts.slice(-5).join("-");
	return maybeId.length >= 24 ? maybeId : makeId();
}

function normalizeTimestamp(value: unknown): string {
	if (typeof value === "string") {
		const parsed = new Date(value);
		if (!Number.isNaN(parsed.valueOf())) return parsed.toISOString();
	}
	if (typeof value === "number" && Number.isFinite(value)) {
		const millis = value > 10_000_000_000 ? value : value * 1000;
		const parsed = new Date(millis);
		if (!Number.isNaN(parsed.valueOf())) return parsed.toISOString();
	}
	return nowIso();
}

export async function importCodex(pool: Pool, since?: Date): Promise<void> {
	const codexRoot = join(homedir(), ".codex");
	const sessionsRoot = join(codexRoot, "sessions");
	const files = (await walk(sessionsRoot)).filter((f) => f.endsWith(".jsonl") && f.includes("/rollout-"));

	for (const file of files) {
		const st = await stat(file);
		if (since && st.mtime < since) continue;
		const raw = await readFile(file, "utf8");
		const lines = raw.split("\n").filter((l) => l.trim().length > 0);
		if (lines.length === 0) continue;

		const threadId = extractThreadIdFromRolloutPath(file);
		await upsertThread(pool, {
			id: threadId,
			sourceAgent: "codex",
			captureMode: "imported",
			title: null,
			cwd: null,
			startedAt: nowIso(),
			thinkingAvailability: "protected",
			memoryAvailability: "metadata_only",
		});

		let seq = 1;
		for (const line of lines) {
			const parsed = safeJsonParse(line) as Record<string, unknown> | undefined;
			if (!parsed) continue;
			const eventType = typeof parsed.type === "string" ? parsed.type : "unknown";
			const createdAt = normalizeTimestamp(parsed.timestamp);
			await insertRawEvent(pool, {
				id: makeId(),
				threadId,
				seq: seq++,
				eventType,
				payload: parsed,
				createdAt,
			});
		}
	}

	const stateDb = join(codexRoot, "state_5.sqlite");
	const threadRows = await readSqliteJson(
		stateDb,
		"select id, title, cwd, git_branch, git_sha, created_at, updated_at, memory_mode from threads",
	);
	for (const row of threadRows) {
		const id = String(row.id ?? "");
		if (!id) continue;
		await upsertThread(pool, {
			id,
			sourceAgent: "codex",
			captureMode: "imported",
			title: (row.title as string | null) ?? null,
			cwd: (row.cwd as string | null) ?? null,
			gitBranch: (row.git_branch as string | null) ?? null,
			gitSha: (row.git_sha as string | null) ?? null,
			startedAt: normalizeTimestamp(row.created_at),
			endedAt: null,
			thinkingAvailability: "protected",
			memoryAvailability: "metadata_only",
		});
	}

	const seqByThread = new Map<string, number>();
	const nextSeq = (threadId: string): number => {
		const current = seqByThread.get(threadId) ?? 1_000_000;
		seqByThread.set(threadId, current + 1);
		return current;
	};

	const goals = await readSqliteJson(
		stateDb,
		"select thread_id, goal_id, objective, status, token_budget, tokens_used, time_used_seconds from thread_goals",
	);
	for (const goal of goals) {
		const threadId = String(goal.thread_id ?? "");
		if (!threadId) continue;
		await insertRawEvent(pool, {
			id: makeId(),
			threadId,
			seq: nextSeq(threadId),
			eventType: "codex_thread_goal",
			payload: {
				type: "thread_goal",
				source: "codex_state_sqlite",
				data: goal,
			},
			createdAt: normalizeTimestamp(goal.created_at),
		});
	}

	const dynamicTools = await readSqliteJson(
		stateDb,
		"select thread_id, position, name, description, input_schema, defer_loading, namespace from thread_dynamic_tools",
	);
	for (const tool of dynamicTools) {
		const threadId = String(tool.thread_id ?? "");
		if (!threadId) continue;
		await insertRawEvent(pool, {
			id: makeId(),
			threadId,
			seq: nextSeq(threadId),
			eventType: "codex_thread_dynamic_tool",
			payload: {
				type: "thread_dynamic_tool",
				source: "codex_state_sqlite",
				data: tool,
			},
			createdAt: normalizeTimestamp(tool.created_at),
		});
	}

	const spawnEdges = await readSqliteJson(
		stateDb,
		"select parent_thread_id, child_thread_id, status from thread_spawn_edges",
	);
	for (const edge of spawnEdges) {
		const parentThreadId = String(edge.parent_thread_id ?? "");
		const childThreadId = String(edge.child_thread_id ?? "");
		if (!parentThreadId && !childThreadId) continue;
		const writeThreadId = parentThreadId || childThreadId;
		await insertRawEvent(pool, {
			id: makeId(),
			threadId: writeThreadId,
			seq: nextSeq(writeThreadId),
			eventType: "codex_thread_spawn_edge",
			payload: {
				type: "thread_spawn_edge",
				source: "codex_state_sqlite",
				data: edge,
			},
			createdAt: normalizeTimestamp(edge.created_at),
		});
	}

	const logDb = join(codexRoot, "logs_2.sqlite");
	const logs = await readSqliteJson(logDb, "select ts, level, target, feedback_log_body, thread_id from logs");
	for (const log of logs) {
		const threadId = String(log.thread_id ?? "");
		if (!threadId) continue;
		await insertRawEvent(pool, {
			id: makeId(),
			threadId,
			seq: nextSeq(threadId),
			eventType: "codex_log",
			payload: log,
			createdAt: normalizeTimestamp(log.ts),
		});
	}
}
