import { describe, expect, it } from "vitest";
import { SessionLoadController } from "../src/client/session-load-controller.js";

describe("SessionLoadController", () => {
	it("invalidates stale session hydrations when a newer load starts", () => {
		const controller = new SessionLoadController();

		const oldSessionLoad = controller.begin();
		const newSessionLoad = controller.begin();

		expect(controller.isCurrent(oldSessionLoad)).toBe(false);
		expect(controller.isCurrent(newSessionLoad)).toBe(true);
	});

	it("invalidates in-flight loads when session ownership is cleared", () => {
		const controller = new SessionLoadController();

		const inFlightHistoryLoad = controller.begin();
		const clearSessionOwnership = controller.begin();

		expect(controller.currentToken).toBe(clearSessionOwnership);
		expect(controller.isCurrent(inFlightHistoryLoad)).toBe(false);
	});
});
