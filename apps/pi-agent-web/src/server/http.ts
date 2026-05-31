import type { IncomingMessage, ServerResponse } from "node:http";

export class BadRequestError extends Error {
	readonly status = 400;

	constructor(message: string) {
		super(message);
		this.name = "BadRequestError";
	}
}

export interface ApiRequestContext {
	request: IncomingMessage;
	response: ServerResponse;
	url: URL;
	segments: string[];
	method: string;
}

export function sendJson(response: ServerResponse, status: number, body: unknown): void {
	response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
	response.end(JSON.stringify(body));
}

export async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
	const chunks: Buffer[] = [];
	for await (const chunk of request) {
		chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
	}
	if (chunks.length === 0) return {};
	let parsed: unknown;
	try {
		parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
	} catch {
		throw new BadRequestError("Invalid JSON request body");
	}
	if (!isRecord(parsed)) throw new BadRequestError("JSON request body must be an object");
	return parsed;
}

export function notFound(response: ServerResponse): void {
	sendJson(response, 404, { error: "Not found" });
}

export function decodePathSegment(value: string | undefined): string | undefined {
	return value ? decodeURIComponent(value) : undefined;
}

export function isBadRequestError(error: unknown): error is BadRequestError {
	return error instanceof BadRequestError;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
