#!/usr/bin/env node
import { createPool, initSchema } from "./db.js";
import { importCodex } from "./import-codex.js";
import { exportData, inspectData } from "./inspect-export.js";
import { normalizeThreads } from "./normalize.js";
import { runWrappedAgent } from "./run-agent.js";
import { createSupabasePool, initSupabaseSchema, inspectSupabaseData } from "./supabase-db.js";
import { syncCodexToSupabase } from "./supabase-sync.js";
import { parseDateArg } from "./utils.js";

function usage(): never {
	process.stdout.write(`trace-collector commands:
  init
  import codex [--since YYYY-MM-DD]
  run --agent <name> [--goal "<text>"] [--verify "<cmd>"]... -- <cmd ...>
  normalize [--thread <id>] [--all]
  inspect threads|steps|memories|events|outcomes|toolcalls|memoryaccesses [--thread <id>] [--limit N]
  export trace|steps|memory|html|bundle [--thread <id>] [--output <path>]
  supabase init
  supabase sync codex --since YYYY-MM-DD
  supabase inspect sessions|events|training [--limit N]
`);
	process.exit(1);
}

function getFlag(args: string[], name: string): string | undefined {
	const idx = args.indexOf(name);
	if (idx < 0) return undefined;
	return args[idx + 1];
}

function getFlags(args: string[], name: string): string[] {
	const values: string[] = [];
	for (let i = 0; i < args.length; i++) {
		if (args[i] === name && args[i + 1]) {
			values.push(args[i + 1]);
			i++;
		}
	}
	return values;
}

async function main(): Promise<void> {
	const args = process.argv.slice(2);
	if (!args.length) usage();

	const pool = createPool();
	try {
		const cmd = args[0];
		if (cmd === "init") {
			await initSchema(pool);
			process.stdout.write("Schema initialized.\n");
			return;
		}

		if (cmd === "import" && args[1] === "codex") {
			await initSchema(pool);
			const since = getFlag(args, "--since");
			await importCodex(pool, since ? parseDateArg(since) : undefined);
			process.stdout.write("Codex import completed.\n");
			return;
		}

		if (cmd === "run") {
			await initSchema(pool);
			const agent = getFlag(args, "--agent");
			if (!agent) throw new Error("--agent is required");
			const goal = getFlag(args, "--goal") ?? null;
			const verifyCommands = getFlags(args, "--verify");
			const sep = args.indexOf("--");
			if (sep < 0 || sep === args.length - 1) throw new Error("run requires -- <cmd ...>");
			const command = args[sep + 1];
			const commandArgs = args.slice(sep + 2);
			const exitCode = await runWrappedAgent(pool, agent, command, commandArgs, goal, verifyCommands);
			process.exit(exitCode);
		}

		if (cmd === "normalize") {
			await initSchema(pool);
			const threadId = getFlag(args, "--thread");
			await normalizeThreads(pool, threadId);
			process.stdout.write("Normalization completed.\n");
			return;
		}

		if (cmd === "inspect") {
			const target = args[1] as
				| "threads"
				| "steps"
				| "memories"
				| "events"
				| "outcomes"
				| "toolcalls"
				| "memoryaccesses"
				| undefined;
			if (!target) throw new Error("inspect target is required");
			const threadId = getFlag(args, "--thread");
			const limitRaw = getFlag(args, "--limit");
			const limit = limitRaw ? Number.parseInt(limitRaw, 10) : 20;
			await inspectData(pool, target, threadId, Number.isFinite(limit) ? limit : 20);
			return;
		}

		if (cmd === "export") {
			const target = args[1] as "trace" | "steps" | "memory" | "html" | "bundle" | undefined;
			if (!target) throw new Error("export target is required");
			const output = getFlag(args, "--output");
			if (!output) throw new Error("--output is required");
			const threadId = getFlag(args, "--thread");
			await exportData(pool, target, output, threadId);
			return;
		}

		if (cmd === "supabase") {
			const supabasePool = createSupabasePool();
			try {
				if (args[1] === "init") {
					await initSupabaseSchema(supabasePool);
					process.stdout.write("Supabase schema initialized.\n");
					return;
				}

				if (args[1] === "sync" && args[2] === "codex") {
					const since = getFlag(args, "--since");
					const summary = await syncCodexToSupabase(supabasePool, since ? parseDateArg(since) : undefined);
					process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
					return;
				}

				if (args[1] === "inspect") {
					const target = args[2] as "sessions" | "events" | "training" | undefined;
					if (!target) throw new Error("supabase inspect target is required");
					const limitRaw = getFlag(args, "--limit");
					const limit = limitRaw ? Number.parseInt(limitRaw, 10) : 20;
					await inspectSupabaseData(supabasePool, target, Number.isFinite(limit) ? limit : 20);
					return;
				}
			} finally {
				await supabasePool.end();
			}
		}

		usage();
	} finally {
		await pool.end();
	}
}

main().catch((err) => {
	process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
	process.exit(1);
});
