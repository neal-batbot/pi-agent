// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { PlatformApi } from "../src/client/api.js";

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("feedback API", () => {
	it("omits the optional comment when the user only selects a rating", async () => {
		const fetch = vi.fn().mockResolvedValue({
			ok: true,
			json: async () => ({ recorded: true }),
		});
		vi.stubGlobal("fetch", fetch);

		await new PlatformApi().sendFeedback("run-1", "helpful");

		expect(fetch).toHaveBeenCalledWith("/api/runs/run-1/feedback", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ rating: "helpful" }),
		});
	});
});
