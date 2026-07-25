import { describe, expect, it } from "vitest";
import { ACCESS_TOKEN_HEADER, authenticate } from "../src/server/auth.js";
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
		authenticate(context, TOKEN, USER);
		expect(context.userId).toBe(USER);
	});

	it("accepts a bearer token", () => {
		const { context } = createContext({ path: "/api/health", headers: { authorization: `Bearer ${TOKEN}` } });
		authenticate(context, TOKEN, USER);
		expect(context.userId).toBe(USER);
	});

	it("accepts a query token, because EventSource cannot set headers", () => {
		const { context } = createContext({ path: `/api/runs/r/events?token=${TOKEN}` });
		authenticate(context, TOKEN, USER);
		expect(context.userId).toBe(USER);
	});

	it("rejects a missing token", () => {
		const { context } = createContext({ path: "/api/health" });
		expect(() => authenticate(context, TOKEN, USER)).toThrow(HttpError);
	});

	it("rejects a wrong token of the same length", () => {
		const { context } = createContext({ path: "/api/health", headers: { [ACCESS_TOKEN_HEADER]: "s3cret-tokeN" } });
		expect(() => authenticate(context, TOKEN, USER)).toThrow(HttpError);
	});

	it("rejects a token that is a prefix of the real one", () => {
		const { context } = createContext({ path: "/api/health", headers: { [ACCESS_TOKEN_HEADER]: TOKEN.slice(0, 4) } });
		expect(() => authenticate(context, TOKEN, USER)).toThrow(HttpError);
	});

	it("leaves userId unset when authentication fails", () => {
		const { context } = createContext({ path: "/api/health", headers: { [ACCESS_TOKEN_HEADER]: "wrong" } });
		expect(() => authenticate(context, TOKEN, USER)).toThrow();
		expect(context.userId).toBeUndefined();
	});
});
