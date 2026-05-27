import { describe, expect, it } from "vitest";
import { ExtensionUiRequestRegistry } from "../src/server/extension-ui-requests.js";

describe("extension UI request registry", () => {
	it("creates pending extension UI requests", () => {
		const registry = new ExtensionUiRequestRegistry();

		const request = registry.create({
			sessionId: "session-1",
			kind: "select",
			expiresAt: 2000,
			payload: { title: "Pick a target", options: ["alpha", "beta"] },
		});

		expect(request).toMatchObject({
			sessionId: "session-1",
			kind: "select",
			status: "pending",
			expiresAt: 2000,
			payload: { title: "Pick a target", options: ["alpha", "beta"] },
		});
		expect(request.id).toMatch(/^ext-ui-/);
		expect(registry.get(request.id)).toEqual(request);
	});

	it("responds to a pending request once", () => {
		const registry = new ExtensionUiRequestRegistry();
		const request = registry.create({ sessionId: "session-1", kind: "confirm" });

		const response = registry.respond({
			requestId: request.id,
			sessionId: "session-1",
			value: true,
		});

		expect(response).toMatchObject({
			requestId: request.id,
			sessionId: "session-1",
			value: true,
		});
		expect(registry.get(request.id)).toMatchObject({ status: "responded", response });
	});

	it("rejects responses from stale sessions", () => {
		const registry = new ExtensionUiRequestRegistry();
		const request = registry.create({ sessionId: "session-1", kind: "input" });

		expect(() =>
			registry.respond({
				requestId: request.id,
				sessionId: "session-2",
				value: "hello",
			}),
		).toThrow("stale session");
	});

	it("rejects double responses", () => {
		const registry = new ExtensionUiRequestRegistry();
		const request = registry.create({ sessionId: "session-1", kind: "status" });

		registry.respond({ requestId: request.id, sessionId: "session-1", value: "ready" });

		expect(() =>
			registry.respond({
				requestId: request.id,
				sessionId: "session-1",
				value: "done",
			}),
		).toThrow("already responded");
	});
});
