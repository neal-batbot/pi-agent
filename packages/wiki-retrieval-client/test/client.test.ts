import { describe, expect, it } from "vitest";
import { RetrievalClient } from "../src/client.js";
import { RetrievalError } from "../src/types.js";

interface Recorded {
	url: string;
	init: RequestInit;
}

function fakeFetch(response: { status?: number; body: unknown }, recorded: Recorded[] = []): typeof fetch {
	return (async (url: string | URL, init?: RequestInit) => {
		recorded.push({ url: String(url), init: init ?? {} });
		return new Response(JSON.stringify(response.body), {
			status: response.status ?? 200,
			headers: { "content-type": "application/json" },
		});
	}) as unknown as typeof fetch;
}

const envelope = (data: unknown) => ({
	ok: true,
	schema_version: "1",
	corpus_revision: "sha256:abc",
	operation: "search",
	data,
});

function client(fetchImpl: typeof fetch, pinnedCorpusRevision?: string) {
	return new RetrievalClient({ baseUrl: "http://127.0.0.1:8611/", token: "t", fetchImpl, pinnedCorpusRevision });
}

describe("request shaping", () => {
	it("sends the bearer token and a JSON body", async () => {
		const recorded: Recorded[] = [];
		await client(fakeFetch({ body: envelope({ model: "m" }) }, recorded)).resolve({ model: "NS800RT1025" });
		expect(recorded[0].url).toBe("http://127.0.0.1:8611/v1/resolve");
		expect((recorded[0].init.headers as Record<string, string>).authorization).toBe("Bearer t");
		expect(JSON.parse(recorded[0].init.body as string)).toEqual({ model: "NS800RT1025" });
	});

	it("omits undefined optional fields rather than sending nulls", async () => {
		const recorded: Recorded[] = [];
		await client(fakeFetch({ body: envelope({}) }, recorded)).search({ model: "m", query: "adc" });
		expect(JSON.parse(recorded[0].init.body as string)).toEqual({ model: "m", query: "adc" });
	});

	it("translates camelCase arguments to the service's snake_case wire format", async () => {
		const recorded: Recorded[] = [];
		await client(fakeFetch({ body: envelope({}) }, recorded)).read({
			path: "a.md",
			startLine: 1,
			endLine: 5,
			revision: "V1.0",
		});
		expect(JSON.parse(recorded[0].init.body as string)).toEqual({
			path: "a.md",
			start_line: 1,
			end_line: 5,
			revision: "V1.0",
		});
	});

	it("pins every call to the session's corpus revision", async () => {
		const recorded: Recorded[] = [];
		await client(fakeFetch({ body: envelope({}) }, recorded), "sha256:pinned").search({ model: "m", query: "adc" });
		expect(JSON.parse(recorded[0].init.body as string).expected_corpus_revision).toBe("sha256:pinned");
	});

	it("pinnedTo produces a client that carries the revision without mutating the original", async () => {
		const recorded: Recorded[] = [];
		const base = client(fakeFetch({ body: envelope({}) }, recorded));
		await base.pinnedTo("sha256:x").search({ model: "m", query: "q" });
		await base.search({ model: "m", query: "q" });
		expect(JSON.parse(recorded[0].init.body as string).expected_corpus_revision).toBe("sha256:x");
		expect(JSON.parse(recorded[1].init.body as string).expected_corpus_revision).toBeUndefined();
	});

	it("does not double a slash when the base URL has a trailing one", async () => {
		const recorded: Recorded[] = [];
		await client(fakeFetch({ body: envelope({}) }, recorded)).facets({ model: "m" });
		expect(recorded[0].url).toBe("http://127.0.0.1:8611/v1/facets");
	});
});

describe("error translation", () => {
	it("surfaces the service's platform error code", async () => {
		const failing = fakeFetch({
			status: 409,
			body: {
				ok: false,
				schema_version: "1",
				operation: "search",
				error: { code: "REVISION_MISMATCH", message: "stale" },
			},
		});
		await expect(client(failing).search({ model: "m", query: "q" })).rejects.toMatchObject({
			code: "REVISION_MISMATCH",
			status: 409,
		});
	});

	it("exposes model suggestions without parsing an error message", async () => {
		const failing = fakeFetch({
			status: 404,
			body: {
				ok: false,
				schema_version: "1",
				operation: "resolve",
				error: {
					code: "MODEL_NOT_FOUND",
					message: 'No indexed model matches "X"',
					details: { suggestions: ["NS800RT1025-DQFCY2"] },
				},
			},
		});
		await expect(client(failing).resolve({ model: "X" })).rejects.toSatisfy((error: unknown) => {
			return error instanceof RetrievalError && error.suggestions[0] === "NS800RT1025-DQFCY2";
		});
	});

	it("falls back to RETRIEVAL_UNAVAILABLE for an unrecognised code", async () => {
		const failing = fakeFetch({
			status: 500,
			body: {
				ok: false,
				schema_version: "1",
				operation: "search",
				error: { code: "SOMETHING_ELSE", message: "boom" },
			},
		});
		await expect(client(failing).search({ model: "m", query: "q" })).rejects.toMatchObject({
			code: "RETRIEVAL_UNAVAILABLE",
		});
	});

	it("reports a non-JSON response as unavailable rather than crashing", async () => {
		const broken = (async () => new Response("<html>502</html>", { status: 502 })) as unknown as typeof fetch;
		await expect(client(broken).search({ model: "m", query: "q" })).rejects.toMatchObject({
			code: "RETRIEVAL_UNAVAILABLE",
			status: 502,
		});
	});

	it("reports a transport failure as unavailable", async () => {
		const broken = (async () => {
			throw new Error("ECONNREFUSED");
		}) as unknown as typeof fetch;
		await expect(client(broken).facets({ model: "m" })).rejects.toMatchObject({
			code: "RETRIEVAL_UNAVAILABLE",
			status: 0,
		});
	});

	it("rejects an ok envelope that carries no data", async () => {
		const empty = fakeFetch({ body: { ok: true, schema_version: "1", operation: "search", corpus_revision: "r" } });
		await expect(client(empty).search({ model: "m", query: "q" })).rejects.toMatchObject({
			code: "RETRIEVAL_UNAVAILABLE",
		});
	});

	it("times out a hung service", async () => {
		const hanging = ((_url: string, init?: RequestInit) =>
			new Promise((_resolve, reject) => {
				init?.signal?.addEventListener("abort", () => {
					const error = new Error("aborted");
					error.name = "AbortError";
					reject(error);
				});
			})) as unknown as typeof fetch;
		const impatient = new RetrievalClient({
			baseUrl: "http://127.0.0.1:8611",
			token: "t",
			fetchImpl: hanging,
			timeoutMs: 5,
		});
		await expect(impatient.facets({ model: "m" })).rejects.toMatchObject({ code: "RETRIEVAL_UNAVAILABLE" });
	});
});
