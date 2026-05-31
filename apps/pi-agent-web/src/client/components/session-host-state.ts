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
		title: "Create or select a session",
		description: "Use the left rail to add a project and start a Pi Agent session.",
	};
}
