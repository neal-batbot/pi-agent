import { describe, expect, it } from "vitest";
import { RateLimiter } from "../src/server/rate-limit.js";

describe("rate limiter", () => {
	it("allows a burst up to capacity and then refuses", () => {
		const at = 0;
		const limiter = new RateLimiter({ capacity: 3, refillPerSecond: 1 }, () => at);

		expect(limiter.tryRemove("u1")).toBe(true);
		expect(limiter.tryRemove("u1")).toBe(true);
		expect(limiter.tryRemove("u1")).toBe(true);
		expect(limiter.tryRemove("u1")).toBe(false);
	});

	it("refills over time at the configured rate", () => {
		let at = 0;
		const limiter = new RateLimiter({ capacity: 2, refillPerSecond: 0.5 }, () => at);
		expect(limiter.tryRemove("u1")).toBe(true);
		expect(limiter.tryRemove("u1")).toBe(true);
		expect(limiter.tryRemove("u1")).toBe(false);

		at = 1000; // half a token: still refused
		expect(limiter.tryRemove("u1")).toBe(false);

		at = 2100; // just over one token refilled
		expect(limiter.tryRemove("u1")).toBe(true);
		expect(limiter.tryRemove("u1")).toBe(false);
	});

	it("tracks each key independently", () => {
		const at = 0;
		const limiter = new RateLimiter({ capacity: 1, refillPerSecond: 1 }, () => at);
		expect(limiter.tryRemove("u1")).toBe(true);
		expect(limiter.tryRemove("u1")).toBe(false);
		expect(limiter.tryRemove("u2")).toBe(true);
	});

	it("never exceeds capacity after a long idle period", () => {
		let at = 0;
		const limiter = new RateLimiter({ capacity: 2, refillPerSecond: 1 }, () => at);
		expect(limiter.tryRemove("u1")).toBe(true);

		at = 3_600_000;
		expect(limiter.tryRemove("u1")).toBe(true);
		expect(limiter.tryRemove("u1")).toBe(true);
		expect(limiter.tryRemove("u1")).toBe(false);
	});
});
