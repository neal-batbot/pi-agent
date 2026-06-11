export interface SessionHostEmptyState {
	title: string;
	description: string;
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
