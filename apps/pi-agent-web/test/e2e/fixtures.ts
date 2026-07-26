import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import type { ApiRequestContext } from "../../src/server/http.js";

export function createApiContext(
	method: string,
	path: string,
	response: ServerResponse,
	body?: Record<string, unknown>,
): ApiRequestContext {
	const requestBody = body === undefined ? [] : [JSON.stringify(body)];
	const request = Readable.from(requestBody) as unknown as IncomingMessage;
	const url = new URL(path, "http://localhost");
	return {
		request,
		response,
		url,
		segments: url.pathname.split("/").filter(Boolean),
		method,
	};
}

export function createJsonResponse(): {
	response: ServerResponse;
	status: () => number;
	readBody: () => unknown;
} {
	let status = 0;
	let body = "";
	const response = {
		writeHead(nextStatus: number) {
			status = nextStatus;
			return response;
		},
		end(chunk?: string | Uint8Array) {
			body = chunk ? String(chunk) : "";
		},
	} as unknown as ServerResponse;
	return {
		response,
		status: () => status,
		readBody: () => JSON.parse(body) as unknown,
	};
}

export async function waitFor(assertion: () => boolean, label: string): Promise<void> {
	for (let attempt = 0; attempt < 40; attempt += 1) {
		if (assertion()) return;
		await new Promise((resolve) => setTimeout(resolve, 5));
	}
	throw new Error(`Timed out waiting for ${label}`);
}

export function asRecord(value: unknown): Record<string, unknown> {
	if (typeof value !== "object" || value === null) throw new Error("Expected object");
	return value as Record<string, unknown>;
}
