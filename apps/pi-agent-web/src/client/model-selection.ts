import type { ModelSelection, ModelSummary } from "../shared/types.js";

export function modelSelectionKey(selection: ModelSelection | undefined): string | undefined {
	return selection ? `${selection.provider}/${selection.id}` : undefined;
}

export function modelSummaryKey(model: Pick<ModelSummary, "id" | "provider">): string {
	return `${model.provider}/${model.id}`;
}

export function firstConfiguredModelKey(models: readonly ModelSummary[], currentKey: string): string {
	const configured = models.find((model) => model.configured);
	return configured ? modelSummaryKey(configured) : currentKey;
}

export function selectedHistoryModelKey(selection: ModelSelection | undefined, currentKey: string): string {
	return modelSelectionKey(selection) || currentKey;
}

export function configuredModelProviders(models: readonly ModelSummary[]): string[] {
	return [...new Set(models.filter((model) => model.configured).map((model) => model.provider))];
}
