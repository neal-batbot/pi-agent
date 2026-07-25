import { timingSafeEqual } from "node:crypto";
import type { ApiRequestContext } from "./http.js";
import { unauthorized } from "./http.js";

/** Header the browser client sends. Phase 2 replaces this with a session cookie. */
export const ACCESS_TOKEN_HEADER = "x-wiki-token";

/**
 * Phase 1 authentication: one invited user, one shared token.
 *
 * Small on purpose. What matters now is that *every* API route runs behind it and
 * that `context.userId` is the only way a handler learns who is asking — so when
 * Phase 2 swaps in real sessions and memberships, the routes do not change.
 *
 * Comparison is constant-time: a token check that leaks its prefix through timing
 * is not a token check.
 */
export function authenticate(context: ApiRequestContext, expectedToken: string, userId: string): void {
	const presented = readToken(context);
	if (!presented || !constantTimeEquals(presented, expectedToken)) {
		throw unauthorized("A valid access token is required");
	}
	context.userId = userId;
}

function readToken(context: ApiRequestContext): string | undefined {
	const header = context.request.headers[ACCESS_TOKEN_HEADER];
	if (typeof header === "string" && header.length > 0) {
		return header;
	}
	const authorization = context.request.headers.authorization;
	if (typeof authorization === "string" && authorization.startsWith("Bearer ")) {
		return authorization.slice("Bearer ".length);
	}
	// EventSource cannot set headers, so the SSE endpoint accepts the token as a
	// query parameter. It never leaves the loopback interface, and Phase 2's cookie
	// removes the need entirely.
	const fromQuery = context.url.searchParams.get("token");
	return fromQuery ?? undefined;
}

function constantTimeEquals(left: string, right: string): boolean {
	const leftBytes = Buffer.from(left, "utf8");
	const rightBytes = Buffer.from(right, "utf8");
	if (leftBytes.byteLength !== rightBytes.byteLength) {
		// Compare against itself so the timing does not depend on length either.
		timingSafeEqual(leftBytes, leftBytes);
		return false;
	}
	return timingSafeEqual(leftBytes, rightBytes);
}
