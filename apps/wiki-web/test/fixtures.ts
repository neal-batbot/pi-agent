import { EventEmitter } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { migrate, SqliteDriver } from "@wiki-platform/db";
import { type ApiRequestContext, createRequestContext } from "../src/server/http.js";
import { PlatformStore } from "../src/server/store.js";

export const SPACE_ID = "0199a000-0000-7000-8000-000000000001";
export const USER_ID = "0199a000-0000-7000-8000-000000000002";
export const CORPUS_REVISION = "sha256:test-corpus";

/**
 * A fake `ServerResponse` that captures what a handler wrote.
 *
 * Real sockets would make every route test a networking test; capturing the
 * writes keeps the assertions about behaviour.
 */
export class CapturedResponse extends EventEmitter {
	status = 0;
	headers: Record<string, string | number | string[]> = {};
	chunks: string[] = [];
	headersSent = false;
	ended = false;

	writeHead(status: number, headers?: Record<string, string | number | string[]>): this {
		this.status = status;
		this.headers = { ...this.headers, ...(headers ?? {}) };
		this.headersSent = true;
		return this;
	}

	write(chunk: string | Buffer): boolean {
		this.chunks.push(chunk.toString());
		return true;
	}

	end(chunk?: string | Buffer): this {
		if (chunk) {
			this.chunks.push(chunk.toString());
		}
		this.ended = true;
		this.emit("finish");
		return this;
	}

	get body(): string {
		return this.chunks.join("");
	}

	json<T = Record<string, unknown>>(): T {
		return JSON.parse(this.body) as T;
	}

	/** SSE frames, split on the blank-line delimiter, comments dropped. */
	get sseFrames(): { id?: number; event?: string; data?: unknown }[] {
		return this.body
			.split("\n\n")
			.filter((frame) => frame.trim().length > 0 && !frame.trimStart().startsWith(":"))
			.map((frame) => {
				const parsed: { id?: number; event?: string; data?: unknown } = {};
				for (const line of frame.split("\n")) {
					if (line.startsWith("id: ")) {
						parsed.id = Number.parseInt(line.slice(4), 10);
					} else if (line.startsWith("event: ")) {
						parsed.event = line.slice(7);
					} else if (line.startsWith("data: ")) {
						parsed.data = JSON.parse(line.slice(6));
					}
				}
				return parsed;
			});
	}
}

export interface RequestOptions {
	readonly method?: string;
	readonly path: string;
	readonly body?: unknown;
	readonly headers?: Record<string, string>;
}

export function createContext(options: RequestOptions): { context: ApiRequestContext; response: CapturedResponse } {
	const payload = options.body === undefined ? undefined : JSON.stringify(options.body);
	const request = Readable.from(payload ? [Buffer.from(payload, "utf8")] : []) as unknown as IncomingMessage;
	request.method = options.method ?? "GET";
	request.url = options.path;
	request.headers = { ...(options.headers ?? {}) };

	const response = new CapturedResponse();
	const context = createRequestContext(request, response as unknown as ServerResponse);
	return { context, response };
}

export async function createTestStore(): Promise<{ database: SqliteDriver; store: PlatformStore }> {
	const database = new SqliteDriver({ location: ":memory:" });
	await migrate(database);
	const at = new Date().toISOString();
	await database.execute("INSERT INTO organizations (id, name, created_at) VALUES ($1, $2, $3)", ["org", "Org", at]);
	await database.execute(
		"INSERT INTO users (id, email, display_name, status, created_at) VALUES ($1, $2, $3, 'active', $4)",
		[USER_ID, "u@localhost", "U", at],
	);
	await database.execute(
		"INSERT INTO users (id, email, display_name, status, created_at) VALUES ($1, $2, $3, 'active', $4)",
		["other-user", "o@localhost", "O", at],
	);
	await database.execute(
		"INSERT INTO knowledge_spaces (id, organization_id, name, created_at) VALUES ($1, $2, $3, $4)",
		[SPACE_ID, "org", "Space", at],
	);
	return { database, store: new PlatformStore(database, SPACE_ID) };
}

export async function seedSession(store: PlatformStore, userId = USER_ID) {
	return store.createSession({
		userId,
		title: "Test session",
		corpusRevision: CORPUS_REVISION,
		packId: "novosense-mcu-dsp",
		packVersion: "0.1.0",
	});
}
