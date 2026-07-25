import { type ChildProcess, spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { RetrievalClient } from "@wiki-platform/retrieval-client";
import type { PlatformConfig } from "./config.js";
import { retrievalBaseUrl } from "./config.js";

const STARTUP_TIMEOUT_MS = 30_000;
const HEALTH_POLL_MS = 250;

function serviceSrcDir(): string {
	return path.resolve(
		path.dirname(fileURLToPath(import.meta.url)),
		"..",
		"..",
		"..",
		"..",
		"packages",
		"wiki-retrieval-service",
		"src",
	);
}

export interface SupervisedRetrieval {
	readonly client: RetrievalClient;
	readonly corpusRevision: string;
	stop(): void;
}

/**
 * Starts the Python Retrieval Service and waits for it to be genuinely ready.
 *
 * "Ready" means `/healthz` returned a corpus revision, not that the process
 * exists: the service opens a 100 MB index at startup, and routing traffic at a
 * process that has not finished that would produce failures that look like corpus
 * problems.
 *
 * The corpus revision it reports becomes the revision every Knowledge Session in
 * this process is pinned to, so the whole platform agrees on which corpus it is
 * answering from.
 */
export async function startRetrieval(config: PlatformConfig): Promise<SupervisedRetrieval> {
	const baseUrl = retrievalBaseUrl(config);
	const client = new RetrievalClient({ baseUrl, token: config.retrieval.token });

	let child: ChildProcess | undefined;

	if (config.retrieval.spawn) {
		child = spawn(
			config.retrieval.pythonBin,
			["-m", "wiki_retrieval", "--host", config.retrieval.host, "--port", String(config.retrieval.port)],
			{
				env: {
					...process.env,
					PYTHONPATH: serviceSrcDir(),
					MCU_CORPUS_ROOT: config.corpusRoot,
					WIKI_RETRIEVAL_TOKEN: config.retrieval.token,
				},
				stdio: ["ignore", "pipe", "pipe"],
			},
		);
		child.stdout?.on("data", (chunk) => process.stdout.write(`[retrieval] ${chunk}`));
		child.stderr?.on("data", (chunk) => process.stderr.write(`[retrieval] ${chunk}`));
		child.on("exit", (code) => {
			if (code !== 0 && code !== null) {
				process.stderr.write(`[retrieval] exited with code ${code}\n`);
			}
		});
	}

	const deadline = Date.now() + STARTUP_TIMEOUT_MS;
	let lastError = "not started";
	while (Date.now() < deadline) {
		try {
			const health = await client.health();
			if (health.corpusRevision) {
				return {
					client: client.pinnedTo(health.corpusRevision),
					corpusRevision: health.corpusRevision,
					stop: () => child?.kill("SIGTERM"),
				};
			}
		} catch (error) {
			lastError = error instanceof Error ? error.message : String(error);
		}
		await delay(HEALTH_POLL_MS);
	}

	child?.kill("SIGTERM");
	throw new Error(
		`Retrieval Service at ${baseUrl} did not become healthy within ${STARTUP_TIMEOUT_MS}ms. Last error: ${lastError}`,
	);
}

function delay(ms: number): Promise<void> {
	return new Promise((resolve) => {
		setTimeout(resolve, ms);
	});
}
