import type { WikiRunEvent } from "@wiki-platform/contracts";
import { describe, expect, it } from "vitest";
import {
	checkAdmission,
	persistRunEvent,
	QueueFullError,
	SessionBusyError,
	UserBusyError,
} from "../src/server/agent-host.js";

const CANDIDATE = { sessionId: "s-new", userId: "u1", userConcurrentLimit: 2 };

describe("admission rules", () => {
	it("admits when the session, user and platform are all under their limits", () => {
		expect(() => checkAdmission([{ sessionId: "s1", userId: "u1" }], CANDIDATE, 6)).not.toThrow();
	});

	it("refuses a second run in the same session", () => {
		expect(() => checkAdmission([{ sessionId: "s-new", userId: "u2" }], CANDIDATE, 6)).toThrow(SessionBusyError);
	});

	it("refuses a user already at their concurrent-turn limit", () => {
		const active = [
			{ sessionId: "s1", userId: "u1" },
			{ sessionId: "s2", userId: "u1" },
		];
		expect(() => checkAdmission(active, CANDIDATE, 6)).toThrow(UserBusyError);
	});

	it("does not let one user's runs count against another", () => {
		const active = [
			{ sessionId: "s1", userId: "u2" },
			{ sessionId: "s2", userId: "u2" },
		];
		expect(() => checkAdmission(active, CANDIDATE, 6)).not.toThrow();
	});

	it("refuses when the platform is at capacity", () => {
		const active = [
			{ sessionId: "s1", userId: "u2" },
			{ sessionId: "s2", userId: "u3" },
		];
		expect(() => checkAdmission(active, CANDIDATE, 2)).toThrow(QueueFullError);
	});
});

const EVENT: WikiRunEvent = { type: "text_delta", runId: "r1", seq: 0, delta: "hi", at: "2026-07-26T00:00:00.000Z" };

describe("event persistence outcomes", () => {
	it("reports a clean write", async () => {
		const store = { appendRunEvent: async () => undefined };
		expect(await persistRunEvent(store, EVENT)).toBe("persisted");
	});

	it("treats a duplicate sequence number as already logged", async () => {
		const store = {
			appendRunEvent: async () => {
				throw new Error("Failed to execute: UNIQUE constraint failed: run_events.run_id, run_events.seq");
			},
		};
		expect(await persistRunEvent(store, EVENT)).toBe("duplicate");
	});

	it("reports any other database failure instead of swallowing it", async () => {
		const store = {
			appendRunEvent: async () => {
				throw new Error("Failed to execute: database or disk is full");
			},
		};
		expect(await persistRunEvent(store, EVENT)).toBe("failed");
	});
});
