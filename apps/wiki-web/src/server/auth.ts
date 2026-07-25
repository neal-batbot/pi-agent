import { createHmac, timingSafeEqual } from "node:crypto";
import type { AuthConfig } from "./config.js";
import type { ApiRequestContext } from "./http.js";
import { unauthorized } from "./http.js";

/** Header the browser client sends. */
export const ACCESS_TOKEN_HEADER = "x-wiki-token";

/**
 * Verifies a Barbot agent JWT offline (HS256, shared secret).
 *
 * Returns `{ userId }` or null. No network round-trip — the platform and the
 * executor share a secret, and the JWT carries the user identity as `sub`.
 * Ported from `sdk/barbot-agent-sdk.mjs` in the Barbot repo.
 */
export function verifyBarbotToken(token: string, secret: string): { userId: string } | null {
	if (!token || !secret) return null;
	const parts = token.split(".");
	if (parts.length !== 3) return null;
	const [header, payload, signature] = parts as [string, string, string];
	const expected = createHmac("sha256", secret).update(`${header}.${payload}`).digest();
	let actual: Buffer;
	try {
		actual = Buffer.from(signature, "base64url");
	} catch {
		return null;
	}
	if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
	try {
		const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Record<string, unknown>;
		if (claims.iss !== "barbot" || claims.scope !== "agent" || typeof claims.sub !== "string") return null;
		if (typeof claims.exp !== "number" || claims.exp < Math.floor(Date.now() / 1000)) return null;
		return { userId: claims.sub };
	} catch {
		return null;
	}
}

/**
 * Authenticates the request and sets `context.userId`.
 *
 * In "token" mode (Phase 1) a single shared token is compared in constant time.
 * In "barbot" mode (Phase 2) the bearer is verified as a Barbot HS256 JWT; the
 * userId comes from the JWT's `sub` claim, no round-trip to the platform needed.
 *
 * `context.userId` is the ONLY channel downstream handlers use for identity:
 * every store query carries it in a WHERE clause, so a forgotten check cannot
 * become a data leak.
 */
export function authenticate(context: ApiRequestContext, auth: AuthConfig): void {
	const presented = readToken(context);
	if (!presented) {
		throw unauthorized("A valid access token is required");
	}
	if (auth.mode === "token") {
		if (!constantTimeEquals(presented, auth.expectedToken)) {
			throw unauthorized("A valid access token is required");
		}
		context.userId = auth.userId;
	} else {
		const claims = verifyBarbotToken(presented, auth.jwtSecret);
		if (!claims) {
			throw unauthorized("A valid Barbot agent token is required");
		}
		context.userId = claims.userId;
	}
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
