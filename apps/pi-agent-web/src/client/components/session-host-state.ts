export interface SessionHostEmptyState {
	title: string;
	description: string;
}

// Shown in the empty composer model pill before any model is configured.
// Mirrors the Chat LangChain model label slot; e2e and contract checks pin it.
export const DEFAULT_EMPTY_COMPOSER_MODEL_LABEL = "gpt-5.3-codex";

export function emptyComposerModelLabel(selectedModelKey: string | undefined): string {
	if (!selectedModelKey) return DEFAULT_EMPTY_COMPOSER_MODEL_LABEL;
	const modelId = selectedModelKey.split("/").at(-1);
	return modelId || selectedModelKey;
}

export function getSessionHostEmptyState(options: {
	selectedSessionTitle: string;
	isSessionHydrating: boolean;
}): SessionHostEmptyState {
	if (options.isSessionHydrating || options.selectedSessionTitle.trim()) {
		return {
			title: "Loading session",
			description: "Hydrating JSONL history.",
		};
	}
	return {
		title: "What can I help with?",
		description: "Start a Pi Agent session in the selected workspace.",
	};
}
