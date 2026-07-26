import { describe, expect, it } from "vitest";
import { respondExtensionUiRequest } from "../src/client/extension-ui-client.js";
import type { ExtensionUiRequest } from "../src/shared/types.js";

describe("extension UI client", () => {
	it("skips when no extension UI request is active", async () => {
		await expect(respondExtensionUiRequest({ request: undefined, value: true })).resolves.toEqual({
			status: "skipped",
		});
	});

	it("posts extension UI responses to the scoped response endpoint", async () => {
		const calls: Array<{ path: string; init?: RequestInit }> = [];

		await expect(
			respondExtensionUiRequest({
				request: createRequest({ id: "request/one", sessionId: "session-1" }),
				value: "safe",
				post: async (path, init) => {
					calls.push({ path, init });
				},
			}),
		).resolves.toEqual({ status: "completed" });

		expect(calls).toEqual([
			{
				path: "/api/extension-ui/request%2Fone/respond",
				init: {
					method: "POST",
					body: JSON.stringify({ sessionId: "session-1", value: "safe" }),
				},
			},
		]);
	});

	it("normalizes response failures for the shell", async () => {
		await expect(
			respondExtensionUiRequest({
				request: createRequest({ id: "request-1", sessionId: "session-1" }),
				value: true,
				post: async () => {
					throw new Error("extension UI expired");
				},
			}),
		).resolves.toEqual({ status: "failed", message: "extension UI expired" });
	});
});

function createRequest(overrides: Partial<ExtensionUiRequest>): ExtensionUiRequest {
	return {
		id: "request-1",
		sessionId: "session-1",
		kind: "select",
		status: "pending",
		createdAt: 1_000,
		...overrides,
	};
}
