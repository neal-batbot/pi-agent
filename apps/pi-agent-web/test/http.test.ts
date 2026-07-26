import type { IncomingMessage } from "node:http";
import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import { BadRequestError, readJson } from "../src/server/http.js";

describe("HTTP helpers", () => {
	it("parses object JSON request bodies", async () => {
		await expect(readJson(requestFrom('{"prompt":"hello"}'))).resolves.toEqual({ prompt: "hello" });
	});

	it("rejects malformed JSON request bodies as bad requests", async () => {
		await expect(readJson(requestFrom("{not json"))).rejects.toThrow(BadRequestError);
		await expect(readJson(requestFrom("{not json"))).rejects.toThrow("Invalid JSON request body");
	});

	it("rejects non-object JSON request bodies as bad requests", async () => {
		await expect(readJson(requestFrom("[]"))).rejects.toThrow("JSON request body must be an object");
	});
});

function requestFrom(body: string): IncomingMessage {
	return Readable.from([body]) as unknown as IncomingMessage;
}
