import type { IncomingMessage, ServerResponse } from "node:http";

export class HttpError extends Error {
	readonly status: number;
	readonly code: string;

	constructor(status: number, code: string, message: string) {
		super(message);
		this.name = "HttpError";
		this.status = status;
		this.code = code;
	}
}

export const badRequest = (message: string) => new HttpError(400, "INVALID_REQUEST", message);
export const unauthorized = (message = "Authentication required") => new HttpError(401, "UNAUTHORIZED", message);
export const forbidden = (message = "Not permitted") => new HttpError(403, "FORBIDDEN", message);
export const notFoundError = (message = "Not found") => new HttpError(404, "NOT_FOUND", message);

export interface ApiRequestContext {
	readonly request: IncomingMessage;
	readonly response: ServerResponse;
	readonly url: URL;
	/** Path split on "/" with empty parts removed, e.g. ["api", "sessions", "abc"]. */
	readonly segments: readonly string[];
	readonly method: string;
	/** The authenticated user, populated by the auth layer before routing. */
	userId?: string;
}

export type RouteHandler = (context: ApiRequestContext) => Promise<boolean>;

/**
 * A chain of handlers, first match wins.
 *
 * Deliberately no router library: the API surface is a dozen routes, and the
 * pattern is already proven in `apps/pi-agent-web`. A dependency here would buy
 * path parameters and cost a supply-chain surface on the process that holds the
 * model key.
 */
export async function runRoutes(context: ApiRequestContext, handlers: readonly RouteHandler[]): Promise<boolean> {
	for (const handler of handlers) {
		if (await handler(context)) {
			return true;
		}
	}
	return false;
}

export function createRequestContext(
	request: IncomingMessage,
	response: ServerResponse,
	origin = "http://127.0.0.1",
): ApiRequestContext {
	// A request line beginning with `//` is protocol-relative to `new URL`, which
	// would make the first path segment the *host* and hide the real route. Collapse
	// leading slashes before parsing so `//api/sessions` cannot become `//api`.
	const requestPath = (request.url ?? "/").replace(/^\/+/, "/");
	const url = new URL(requestPath, origin);
	return {
		request,
		response,
		url,
		segments: url.pathname.split("/").filter((segment) => segment.length > 0),
		method: (request.method ?? "GET").toUpperCase(),
	};
}

export function sendJson(response: ServerResponse, status: number, body: unknown): void {
	const encoded = Buffer.from(JSON.stringify(body), "utf8");
	response.writeHead(status, {
		"content-type": "application/json; charset=utf-8",
		"content-length": String(encoded.byteLength),
		"cache-control": "no-store",
	});
	response.end(encoded);
}

export function sendError(response: ServerResponse, error: unknown): void {
	if (error instanceof HttpError) {
		sendJson(response, error.status, { error: { code: error.code, message: error.message } });
		return;
	}
	// Never leak an internal message: it can carry a path or a query.
	sendJson(response, 500, { error: { code: "INTERNAL", message: "Internal error" } });
}

export function notFound(response: ServerResponse): void {
	sendJson(response, 404, { error: { code: "NOT_FOUND", message: "Not found" } });
}

const MAX_BODY_BYTES = 256 * 1024;

export async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of request) {
		size += (chunk as Buffer).byteLength;
		if (size > MAX_BODY_BYTES) {
			throw badRequest("Request body too large");
		}
		chunks.push(chunk as Buffer);
	}
	if (size === 0) {
		return {};
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
	} catch {
		throw badRequest("Body must be valid JSON");
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		throw badRequest("Body must be a JSON object");
	}
	return parsed as Record<string, unknown>;
}

export function requireString(body: Record<string, unknown>, key: string, maxLength = 8000): string {
	const value = body[key];
	if (typeof value !== "string" || value.trim().length === 0) {
		throw badRequest(`"${key}" is required`);
	}
	if (value.length > maxLength) {
		throw badRequest(`"${key}" exceeds ${maxLength} characters`);
	}
	return value.trim();
}

export function optionalString(body: Record<string, unknown>, key: string, maxLength = 8000): string | undefined {
	if (body[key] === undefined || body[key] === null) {
		return undefined;
	}
	return requireString(body, key, maxLength);
}
