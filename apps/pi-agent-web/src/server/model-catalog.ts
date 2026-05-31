import type { Api, Model } from "@earendil-works/pi-ai";
import { AuthStorage, ModelRegistry } from "@earendil-works/pi-coding-agent";
import type { ModelSelection, ModelSummary } from "../shared/types.js";

export function toModelSummaries(
	models: Array<Pick<Model<Api>, "provider" | "id" | "name" | "contextWindow" | "maxTokens" | "reasoning" | "input">>,
	isConfigured: (model: Pick<Model<Api>, "provider" | "id">) => boolean,
): ModelSummary[] {
	return models
		.map((model) => ({
			provider: model.provider,
			id: model.id,
			name: model.name || model.id,
			contextWindow: model.contextWindow,
			maxTokens: model.maxTokens,
			reasoning: model.reasoning,
			supportsImages: model.input.includes("image"),
			configured: isConfigured(model),
		}))
		.sort((a, b) => {
			const provider = a.provider.localeCompare(b.provider);
			return provider === 0 ? a.id.localeCompare(b.id) : provider;
		});
}

export function listModelSummaries(): ModelSummary[] {
	const authStorage = AuthStorage.create();
	const registry = ModelRegistry.create(authStorage);
	return toModelSummaries(registry.getAll(), (model) => {
		const found = registry.find(model.provider, model.id);
		return found ? registry.hasConfiguredAuth(found) : false;
	});
}

export function readModelSelection(value: unknown, models: ModelSummary[]): ModelSelection | undefined {
	if (!isRecord(value)) return undefined;
	const provider = typeof value.provider === "string" ? value.provider.trim() : "";
	const id = typeof value.id === "string" ? value.id.trim() : "";
	if (!provider || !id) return undefined;
	if (!models.some((model) => model.provider === provider && model.id === id)) return undefined;
	return { provider, id };
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}
