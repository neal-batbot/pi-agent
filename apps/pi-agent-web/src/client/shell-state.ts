const SELECTION_STORAGE_KEY = "pi-agent-web:selected-shell-state";

export interface PersistedSelection {
	projectId?: string;
	workspaceId?: string;
	sessionId?: string;
}

export function readPersistedSelection(storage: Storage = localStorage): PersistedSelection {
	const stored = storage.getItem(SELECTION_STORAGE_KEY);
	if (!stored) return {};
	try {
		const value = JSON.parse(stored) as unknown;
		if (typeof value !== "object" || value === null) return {};
		const record = value as Record<string, unknown>;
		return {
			projectId: typeof record.projectId === "string" ? record.projectId : undefined,
			workspaceId: typeof record.workspaceId === "string" ? record.workspaceId : undefined,
			sessionId: typeof record.sessionId === "string" ? record.sessionId : undefined,
		};
	} catch {
		return {};
	}
}

export function writePersistedSelection(selection: PersistedSelection, storage: Storage = localStorage): void {
	storage.setItem(SELECTION_STORAGE_KEY, JSON.stringify(selection));
}
