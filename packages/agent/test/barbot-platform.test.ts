import { describe, expect, it, vi } from "vitest";
import { buildBarbotUsageRecord, createBarbotClient, resolveBarbotConfigFromEnv } from "../src/barbot-platform.js";

describe("barbot platform integration", () => {
	it("builds a usage record from assistant usage", () => {
		const record = buildBarbotUsageRecord(
			{
				provider: "anthropic",
				model: "claude-sonnet-4-5",
				timestamp: Date.now(),
				usage: {
					input: 10,
					output: 20,
					cacheRead: 5,
					cacheWrite: 1,
					totalTokens: 36,
					cost: {
						input: 0.001,
						output: 0.002,
						cacheRead: 0.0001,
						cacheWrite: 0.0002,
						total: 0.0033,
					},
				},
			},
			"cli_agent",
		);

		expect(record).toMatchObject({
			product: "cli_agent",
			type: "chat",
			provider: "anthropic",
			model: "claude-sonnet-4-5",
			tokens: 36,
			cost: 0.0033,
		});
		expect(record.metadata).toMatchObject({
			input_tokens: 10,
			output_tokens: 20,
			cache_read_tokens: 5,
			cache_write_tokens: 1,
		});
	});

	it("resolves opt-in config from environment", () => {
		const config = resolveBarbotConfigFromEnv({
			BARBOT_BASE_URL: "https://barbot.example/",
			BARBOT_API_KEY: "sk_test",
		});

		expect(config).toEqual({
			baseUrl: "https://barbot.example/",
			apiKey: "sk_test",
			productCode: "cli_agent",
		});
	});

	it("checks entitlement with bearer auth", async () => {
		const fetcher = vi.fn(
			async () =>
				new Response(
					JSON.stringify({
						code: 0,
						data: {
							allowed: true,
							product: "cli_agent",
							plan: "Pro Plan",
							quota: {},
							features: {},
						},
					}),
					{ status: 200 },
				),
		);
		const client = createBarbotClient({
			baseUrl: "https://barbot.example",
			apiKey: "sk_test",
			productCode: "cli_agent",
			fetcher,
		});

		await client.checkEntitlement();

		expect(fetcher).toHaveBeenCalledWith(
			"https://barbot.example/api/v1/entitlement?product=cli_agent",
			expect.objectContaining({
				headers: expect.objectContaining({ Authorization: "Bearer sk_test" }),
			}),
		);
	});
});
