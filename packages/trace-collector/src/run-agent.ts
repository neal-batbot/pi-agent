import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import type { Pool } from "pg";
import { insertFileChange, insertRawEvent, insertToolCall, upsertThread } from "./db.js";
import { makeId, nowIso, shortHash } from "./utils.js";

const execFileAsync = promisify(execFile);

async function gitValue(args: string[], cwd: string): Promise<string | null> {
	try {
		const { stdout } = await execFileAsync("git", args, { cwd });
		const value = stdout.trim();
		return value.length ? value : null;
	} catch {
		return null;
	}
}

async function gitOutput(args: string[], cwd: string): Promise<string> {
	try {
		const { stdout } = await execFileAsync("git", args, { cwd, maxBuffer: 16 * 1024 * 1024 });
		return stdout;
	} catch {
		return "";
	}
}

export async function runWrappedAgent(
	pool: Pool,
	agent: string,
	command: string,
	args: string[],
	userGoal: string | null,
	verifyCommands: string[],
): Promise<number> {
	const threadId = makeId();
	const startedAt = nowIso();
	const cwd = process.cwd();
	const gitBranch = await gitValue(["rev-parse", "--abbrev-ref", "HEAD"], cwd);
	const gitSha = await gitValue(["rev-parse", "HEAD"], cwd);

	await upsertThread(pool, {
		id: threadId,
		sourceAgent: agent,
		captureMode: "wrapped",
		title: `${agent} run`,
		userGoal,
		cwd,
		gitBranch,
		gitSha,
		startedAt,
		thinkingAvailability: "unavailable",
		memoryAvailability: "unavailable",
	});

	let seq = 1;
	await insertRawEvent(pool, {
		id: makeId(),
		threadId,
		seq: seq++,
		eventType: "run_start",
		payload: { agent, command, args, cwd, startedAt, userGoal },
		createdAt: startedAt,
	});
	await insertToolCall(pool, {
		id: makeId(),
		threadId,
		toolName: command,
		args: { argv: args, cwd, userGoal, kind: "wrapped_run" },
		startedAt,
	});

	const child = spawn(command, args, { cwd, env: process.env, shell: false });
	child.stdout.setEncoding("utf8");
	child.stderr.setEncoding("utf8");

	child.stdout.on("data", (chunk: string) => {
		void insertRawEvent(pool, {
			id: makeId(),
			threadId,
			seq: seq++,
			eventType: "stdout",
			payload: { chunk },
			createdAt: nowIso(),
		});
	});

	child.stderr.on("data", (chunk: string) => {
		void insertRawEvent(pool, {
			id: makeId(),
			threadId,
			seq: seq++,
			eventType: "stderr",
			payload: { chunk },
			createdAt: nowIso(),
		});
	});

	const exitCode = await new Promise<number>((resolve, reject) => {
		child.on("error", reject);
		child.on("close", (code) => resolve(code ?? 1));
	});

	const verificationResults: Array<{ command: string; exitCode: number }> = [];
	for (const verifyCommand of verifyCommands) {
		const verifyStartedAt = nowIso();
		const verifyToolCallId = makeId();
		await insertRawEvent(pool, {
			id: makeId(),
			threadId,
			seq: seq++,
			eventType: "verification_start",
			payload: { command: verifyCommand, startedAt: verifyStartedAt },
			createdAt: verifyStartedAt,
		});
		await insertToolCall(pool, {
			id: verifyToolCallId,
			threadId,
			toolName: "verification_command",
			args: { command: verifyCommand, cwd },
			startedAt: verifyStartedAt,
		});

		const verifyExitCode = await new Promise<number>((resolve) => {
			const verifyChild = spawn("sh", ["-lc", verifyCommand], { cwd, env: process.env, shell: false });
			verifyChild.stdout.setEncoding("utf8");
			verifyChild.stderr.setEncoding("utf8");

			verifyChild.stdout.on("data", (chunk: string) => {
				void insertRawEvent(pool, {
					id: makeId(),
					threadId,
					seq: seq++,
					eventType: "verification_stdout",
					payload: { command: verifyCommand, chunk },
					createdAt: nowIso(),
				});
			});
			verifyChild.stderr.on("data", (chunk: string) => {
				void insertRawEvent(pool, {
					id: makeId(),
					threadId,
					seq: seq++,
					eventType: "verification_stderr",
					payload: { command: verifyCommand, chunk },
					createdAt: nowIso(),
				});
			});
			verifyChild.on("error", () => resolve(1));
			verifyChild.on("close", (code) => resolve(code ?? 1));
		});

		verificationResults.push({ command: verifyCommand, exitCode: verifyExitCode });
		await insertToolCall(pool, {
			id: makeId(),
			threadId,
			toolName: "verification_command_result",
			args: { command: verifyCommand },
			startedAt: verifyStartedAt,
			finishedAt: nowIso(),
			exitCode: verifyExitCode,
			isError: verifyExitCode !== 0,
		});
		await insertRawEvent(pool, {
			id: makeId(),
			threadId,
			seq: seq++,
			eventType: "verification_end",
			payload: { command: verifyCommand, exitCode: verifyExitCode, endedAt: nowIso() },
			createdAt: nowIso(),
		});
	}

	const endedAt = nowIso();
	const nameStatus = await gitOutput(["diff", "--name-status"], cwd);
	const files = nameStatus
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean)
		.map((line) => {
			const [op, ...rest] = line.split(/\s+/);
			return { op, path: rest.join(" ") };
		});

	for (const file of files) {
		const patch = await gitOutput(["diff", "--", file.path], cwd);
		await insertFileChange(pool, {
			id: makeId(),
			threadId,
			path: file.path,
			op: file.op || "M",
			beforeHash: null,
			afterHash: shortHash(patch),
			patchText: patch || null,
		});
	}

	await insertRawEvent(pool, {
		id: makeId(),
		threadId,
		seq: seq++,
		eventType: "run_end",
		payload: { exitCode, endedAt, changedFiles: files.map((f) => ({ path: f.path, op: f.op })) },
		createdAt: endedAt,
	});

	if (files.length > 0) {
		await insertRawEvent(pool, {
			id: makeId(),
			threadId,
			seq: seq++,
			eventType: "git_diff_snapshot",
			payload: { nameStatus, changedFilesCount: files.length },
			createdAt: endedAt,
		});
	}

	await pool.query("update threads set ended_at=$2, updated_at=now() where id=$1", [threadId, endedAt]);
	await pool.query(
		`insert into outcomes (thread_id, task_success, user_acceptance, final_summary, notes)
     values ($1,$2,$3,$4,$5)
     on conflict (thread_id) do update set task_success=excluded.task_success, notes=excluded.notes`,
		[
			threadId,
			exitCode === 0 ? "success" : "fail",
			"unknown",
			null,
			JSON.stringify({
				wrappedExitCode: exitCode,
				verifications: verificationResults,
			}),
		],
	);

	return exitCode;
}
