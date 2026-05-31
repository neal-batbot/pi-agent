import { Buffer } from "node:buffer";
import { type ChildProcess, spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { PackageActionResult, PackageScope } from "../shared/types.js";

const WORKER_RESULT_PREFIX = "__PI_AGENT_WEB_PACKAGE_RESULT__";
const CHILD_KILL_GRACE_MS = 1_000;

export type PackageActionProcessInput =
	| { action: "install"; source: string; scope: PackageScope; workspacePath?: string }
	| { action: "remove"; source: string; scope: PackageScope; workspacePath?: string }
	| { action: "update"; source?: string; scope: PackageScope; workspacePath?: string };

interface AbortableChildProcessInput {
	command: string;
	args: string[];
	cwd?: string;
	signal?: AbortSignal;
	killGraceMs?: number;
}

export async function runPackageActionInProcess(
	input: PackageActionProcessInput,
	signal?: AbortSignal,
): Promise<PackageActionResult> {
	const output = await runAbortableChildProcess({
		command: process.execPath,
		args: [resolveTsxCliPath(), resolvePackageActionWorkerPath(), encodePackageActionWorkerInput(input)],
		cwd: input.workspacePath,
		signal,
	});
	return parsePackageActionWorkerOutput(output.stdout);
}

export function encodePackageActionWorkerInput(input: PackageActionProcessInput): string {
	return Buffer.from(JSON.stringify(input), "utf8").toString("base64url");
}

export function decodePackageActionWorkerInput(encoded: string): PackageActionProcessInput {
	const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as unknown;
	if (!isRecord(parsed)) throw new Error("Invalid package action worker input");
	const action = parsed.action;
	if (action !== "install" && action !== "remove" && action !== "update") {
		throw new Error("Invalid package action");
	}
	const scope = parsed.scope;
	if (scope !== "project" && scope !== "global") throw new Error("Invalid package action scope");
	if (parsed.source !== undefined && typeof parsed.source !== "string") {
		throw new Error("Invalid package action source");
	}
	if (parsed.workspacePath !== undefined && typeof parsed.workspacePath !== "string") {
		throw new Error("Invalid package action workspace path");
	}
	const source = parsed.source;
	if (action === "install" || action === "remove") {
		if (!source) throw new Error(`Package ${action} requires a source`);
		return {
			action,
			source,
			scope,
			workspacePath: parsed.workspacePath,
		};
	}
	return {
		action,
		source: parsed.source,
		scope,
		workspacePath: parsed.workspacePath,
	};
}

export function encodePackageActionWorkerResult(result: PackageActionResult): string {
	return `${WORKER_RESULT_PREFIX}${JSON.stringify(result)}`;
}

export async function runAbortableChildProcess({
	command,
	args,
	cwd,
	signal,
	killGraceMs = CHILD_KILL_GRACE_MS,
}: AbortableChildProcessInput): Promise<{ stdout: string; stderr: string }> {
	if (signal?.aborted) throw new PackageProcessCancelledError();
	const child = spawn(command, args, {
		cwd,
		env: process.env,
		stdio: ["ignore", "pipe", "pipe"],
	});
	let stdout = "";
	let stderr = "";
	let killTimer: NodeJS.Timeout | undefined;
	const cleanup = (): void => {
		if (killTimer) clearTimeout(killTimer);
		signal?.removeEventListener("abort", abortChild);
	};
	const abortChild = (): void => {
		terminateChildProcess(child, killGraceMs, (timer) => {
			killTimer = timer;
		});
	};
	signal?.addEventListener("abort", abortChild, { once: true });
	child.stdout.setEncoding("utf8");
	child.stderr.setEncoding("utf8");
	child.stdout.on("data", (chunk: string) => {
		stdout += chunk;
	});
	child.stderr.on("data", (chunk: string) => {
		stderr += chunk;
	});
	return new Promise((resolve, reject) => {
		child.once("error", (error) => {
			cleanup();
			reject(signal?.aborted ? new PackageProcessCancelledError() : error);
		});
		child.once("close", (code, signalName) => {
			cleanup();
			if (signal?.aborted) {
				reject(new PackageProcessCancelledError());
				return;
			}
			if (code === 0) {
				resolve({ stdout, stderr });
				return;
			}
			const suffix = signalName ? ` by signal ${signalName}` : ` with code ${code ?? "unknown"}`;
			reject(new Error(`Package action worker exited${suffix}: ${stderr.trim() || stdout.trim()}`));
		});
	});
}

export class PackageProcessCancelledError extends Error {
	constructor() {
		super("Package action process cancelled");
		this.name = "PackageProcessCancelledError";
	}
}

function parsePackageActionWorkerOutput(stdout: string): PackageActionResult {
	const line = stdout
		.split(/\r?\n/)
		.reverse()
		.find((entry) => entry.startsWith(WORKER_RESULT_PREFIX));
	if (!line) throw new Error("Package action worker did not return a result");
	const parsed = JSON.parse(line.slice(WORKER_RESULT_PREFIX.length)) as unknown;
	if (!isPackageActionResult(parsed)) throw new Error("Package action worker returned an invalid result");
	return parsed;
}

function resolveTsxCliPath(): string {
	const require = createRequire(import.meta.url);
	return join(dirname(require.resolve("tsx")), "cli.mjs");
}

function resolvePackageActionWorkerPath(): string {
	return fileURLToPath(new URL("./package-action-worker.ts", import.meta.url));
}

function terminateChildProcess(
	child: ChildProcess,
	killGraceMs: number,
	setTimer: (timer: NodeJS.Timeout) => void,
): void {
	if (child.exitCode !== null || child.signalCode !== null) return;
	child.kill("SIGTERM");
	setTimer(
		setTimeout(() => {
			if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
		}, killGraceMs),
	);
}

function isPackageActionResult(value: unknown): value is PackageActionResult {
	if (!isRecord(value)) return false;
	const action = value.action;
	return (
		(action === "install" ||
			action === "remove" ||
			action === "update" ||
			action === "reload" ||
			action === "enable" ||
			action === "disable" ||
			action === "cancel") &&
		(value.source === undefined || typeof value.source === "string") &&
		(value.scope === undefined || value.scope === "project" || value.scope === "global") &&
		(value.removed === undefined || typeof value.removed === "boolean") &&
		Array.isArray(value.events) &&
		value.events.every((event) => typeof event === "string")
	);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}
