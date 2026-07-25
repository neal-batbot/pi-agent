import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ACCESS_TOKEN_HEADER, authenticate, verifyBarbotToken } from "../src/server/auth.js";
import { HttpError, readJson, requireString, sendError, sendJson } from "../src/server/http.js";
import { createContext } from "./fixtures.js";

const TOKEN = "s3cret-token";
const USER = "user-1";

describe("request parsing", () => {
	it("splits the path into segments", () => {
		const { context } = createContext({ path: "/api/sessions/abc/messages" });
		expect(context.segments).toEqual(["api", "sessions", "abc", "messages"]);
	});

	it("ignores trailing and doubled slashes", () => {
		const { context } = createContext({ path: "//api//sessions//" });
		expect(context.segments).toEqual(["api", "sessions"]);
	});

	it("exposes query parameters", () => {
		const { context } = createContext({ path: "/api/wiki/search?q=ADC&limit=3" });
		expect(context.url.searchParams.get("q")).toBe("ADC");
	});

	it("uppercases the method", () => {
		const { context } = createContext({ path: "/api/health", method: "get" });
		expect(context.method).toBe("GET");
	});
});

describe("body handling", () => {
	it("parses a JSON object", async () => {
		const { context } = createContext({ path: "/", method: "POST", body: { content: "hello" } });
		expect(await readJson(context.request)).toEqual({ content: "hello" });
	});

	it("treats an empty body as an empty object", async () => {
		const { context } = createContext({ path: "/", method: "POST" });
		expect(await readJson(context.request)).toEqual({});
	});

	it("rejects a JSON array, which would bypass field validation", async () => {
		const { context } = createContext({ path: "/", method: "POST", body: ["a"] });
		await expect(readJson(context.request)).rejects.toBeInstanceOf(HttpError);
	});

	it("rejects malformed JSON", async () => {
		const { context } = createContext({ path: "/", method: "POST" });
		Object.assign(context.request, {
			[Symbol.asyncIterator]: async function* () {
				yield Buffer.from("{not json", "utf8");
			},
		});
		await expect(readJson(context.request)).rejects.toBeInstanceOf(HttpError);
	});

	it("requires a non-empty string field", () => {
		expect(() => requireString({ content: "  " }, "content")).toThrow(HttpError);
		expect(() => requireString({}, "content")).toThrow(HttpError);
		expect(requireString({ content: "  hi  " }, "content")).toBe("hi");
	});

	it("rejects an over-long field rather than truncating it", () => {
		expect(() => requireString({ content: "x".repeat(20) }, "content", 10)).toThrow(/exceeds 10/);
	});
});

describe("error responses", () => {
	it("keeps the status and code of a known error", () => {
		const { response } = createContext({ path: "/" });
		sendError(response as never, new HttpError(409, "SESSION_BUSY", "busy"));
		expect(response.status).toBe(409);
		expect(response.json()).toEqual({ error: { code: "SESSION_BUSY", message: "busy" } });
	});

	it("does not leak an internal message", () => {
		const { response } = createContext({ path: "/" });
		sendError(response as never, new Error("connect ECONNREFUSED /var/secret/path.sock"));
		expect(response.status).toBe(500);
		expect(response.body).not.toContain("secret");
	});

	it("marks JSON responses no-store, so an answer is not cached by a proxy", () => {
		const { response } = createContext({ path: "/" });
		sendJson(response as never, 200, { ok: true });
		expect(response.headers["cache-control"]).toBe("no-store");
	});
});

describe("authentication", () => {
	it("accepts the token header and records the user", () => {
		const { context } = createContext({ path: "/api/health", headers: { [ACCESS_TOKEN_HEADER]: TOKEN } });
		authenticate(context, { mode: "token", expectedToken: TOKEN, userId: USER });
		expect(context.userId).toBe(USER);
	});

	it("accepts a bearer token", () => {
		const { context } = createContext({ path: "/api/health", headers: { authorization: `Bearer ${TOKEN}` } });
		authenticate(context, { mode: "token", expectedToken: TOKEN, userId: USER });
		expect(context.userId).toBe(USER);
	});

	it("accepts a query token, because EventSource cannot set headers", () => {
		const { context } = createContext({ path: `/api/runs/r/events?token=${TOKEN}` });
		authenticate(context, { mode: "token", expectedToken: TOKEN, userId: USER });
		expect(context.userId).toBe(USER);
	});

	it("rejects a missing token", () => {
		const { context } = createContext({ path: "/api/health" });
		expect(() => authenticate(context, { mode: "token", expectedToken: TOKEN, userId: USER })).toThrow(HttpError);
	});

	it("rejects a wrong token of the same length", () => {
		const { context } = createContext({ path: "/api/health", headers: { [ACCESS_TOKEN_HEADER]: "s3cret-tokeN" } });
		expect(() => authenticate(context, { mode: "token", expectedToken: TOKEN, userId: USER })).toThrow(HttpError);
	});

	it("rejects a token that is a prefix of the real one", () => {
		const { context } = createContext({ path: "/api/health", headers: { [ACCESS_TOKEN_HEADER]: TOKEN.slice(0, 4) } });
		expect(() => authenticate(context, { mode: "token", expectedToken: TOKEN, userId: USER })).toThrow(HttpError);
	});

	it("leaves userId unset when authentication fails", () => {
		const { context } = createContext({ path: "/api/health", headers: { [ACCESS_TOKEN_HEADER]: "wrong" } });
		expect(() => authenticate(context, { mode: "token", expectedToken: TOKEN, userId: USER })).toThrow();
		expect(context.userId).toBeUndefined();
	});
});

// ---------------------------------------------------------------------------
// Barbot JWT verification
// ---------------------------------------------------------------------------

const JWT_SECRET = "barbot-test-secret";
const BARBOT_USER_ID = "user-barbot-001";

function makeJwt(claims: Record<string, unknown>, secret: string = JWT_SECRET): string {
	const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
	const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
	const sig = createHmac("sha256", secret).update(`${header}.${payload}`).digest("base64url");
	return `${header}.${payload}.${sig}`;
}

function validClaims(): Record<string, unknown> {
	return {
		iss: "barbot",
		scope: "agent",
		sub: BARBOT_USER_ID,
		exp: Math.floor(Date.now() / 1000) + 900,
	};
}

describe("verifyBarbotToken", () => {
	it("returns the userId for a valid token", () => {
		const jwt = makeJwt(validClaims());
		expect(verifyBarbotToken(jwt, JWT_SECRET)).toEqual({ userId: BARBOT_USER_ID });
	});

	it("returns null for a wrong secret", () => {
		const jwt = makeJwt(validClaims());
		expect(verifyBarbotToken(jwt, "wrong-secret")).toBeNull();
	});

	it("returns null for an expired token", () => {
		const jwt = makeJwt({ ...validClaims(), exp: Math.floor(Date.now() / 1000) - 1 });
		expect(verifyBarbotToken(jwt, JWT_SECRET)).toBeNull();
	});

	it("returns null when iss is not barbot", () => {
		const jwt = makeJwt({ ...validClaims(), iss: "other" });
		expect(verifyBarbotToken(jwt, JWT_SECRET)).toBeNull();
	});

	it("returns null when scope is not agent", () => {
		const jwt = makeJwt({ ...validClaims(), scope: "web" });
		expect(verifyBarbotToken(jwt, JWT_SECRET)).toBeNull();
	});

	it("returns null for a tampered payload", () => {
		const jwt = makeJwt(validClaims());
		const [h, _p, s] = jwt.split(".");
		const tamperedPayload = Buffer.from(JSON.stringify({ ...validClaims(), sub: "attacker" })).toString("base64url");
		expect(verifyBarbotToken(`${h}.${tamperedPayload}.${s}`, JWT_SECRET)).toBeNull();
	});
});

describe("barbot authenticate mode", () => {
	it("accepts a valid Barbot JWT and sets userId from sub", () => {
		const jwt = makeJwt(validClaims());
		const { context } = createContext({ path: "/api/health", headers: { authorization: `Bearer ${jwt}` } });
		authenticate(context, { mode: "barbot", jwtSecret: JWT_SECRET });
		expect(context.userId).toBe(BARBOT_USER_ID);
	});

	it("rejects an expired Barbot JWT", () => {
		const jwt = makeJwt({ ...validClaims(), exp: Math.floor(Date.now() / 1000) - 1 });
		const { context } = createContext({ path: "/api/health", headers: { authorization: `Bearer ${jwt}` } });
		expect(() => authenticate(context, { mode: "barbot", jwtSecret: JWT_SECRET })).toThrow(HttpError);
	});

	it("also accepts the token via query parameter for EventSource", () => {
		const jwt = makeJwt(validClaims());
		const { context } = createContext({ path: `/api/runs/r/events?token=${jwt}` });
		authenticate(context, { mode: "barbot", jwtSecret: JWT_SECRET });
		expect(context.userId).toBe(BARBOT_USER_ID);
	});
});
