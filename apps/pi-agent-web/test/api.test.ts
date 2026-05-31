import { describe, expect, it } from "vitest";
import { api } from "../src/client/api.js";

describe("client api helper", () => {
	it("surfaces structured server error messages", async () => {
		const originalFetch = globalThis.fetch;
		globalThis.fetch = (async () =>
			({
				ok: false,
				status: 409,
				json: async () => ({ error: "Project path already exists" }),
			}) as unknown as Response) as typeof fetch;
		try {
			await expect(api("/api/projects")).rejects.toThrow("Project path already exists");
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("falls back to HTTP status when error body is not JSON", async () => {
		const originalFetch = globalThis.fetch;
		globalThis.fetch = (async () =>
			({
				ok: false,
				status: 502,
				json: async () => {
					throw new Error("Bad gateway");
				},
			}) as unknown as Response) as typeof fetch;
		try {
			await expect(api("/api/projects")).rejects.toThrow("Request failed: 502");
		} finally {
			globalThis.fetch = originalFetch;
		}
	});
});
