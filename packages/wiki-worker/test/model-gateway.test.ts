import { describe, expect, it } from "vitest";
import { createModelGateway, parseExtraModels } from "../src/model-gateway.js";

const BASE = {
	providerName: "deepseek",
	baseUrl: "https://api.example.local/v1",
	api: "openai-completions",
	modelId: "v4-flash",
	modelLabel: "Flash",
	apiKey: "test-key",
};

describe("model gateway", () => {
	it("offers the default model alone when no extras are configured", () => {
		const gateway = createModelGateway(BASE);
		expect(gateway.models).toEqual([{ id: "v4-flash", label: "Flash" }]);
		expect(gateway.modelRegistry.find("deepseek", "v4-flash")).toBeDefined();
	});

	it("registers extra models and resolves each from the registry", () => {
		const gateway = createModelGateway({
			...BASE,
			extraModels: [
				{ id: "v4-pro", label: "Pro" },
				{ id: "v4-flash", label: "duplicate of the default" },
			],
		});

		expect(gateway.models).toEqual([
			{ id: "v4-flash", label: "Flash" },
			{ id: "v4-pro", label: "Pro" },
		]);
		expect(gateway.modelRegistry.find("deepseek", "v4-pro")).toBeDefined();
		expect(gateway.modelId).toBe("v4-flash");
	});
});

describe("parseExtraModels", () => {
	it("pairs ids with position-aligned labels and falls back to the id", () => {
		expect(parseExtraModels("a, b,c", "Alpha,, ")).toEqual([
			{ id: "a", label: "Alpha" },
			{ id: "b", label: "b" },
			{ id: "c", label: "c" },
		]);
	});

	it("returns nothing when unset", () => {
		expect(parseExtraModels(undefined, "Alpha")).toEqual([]);
	});
});
