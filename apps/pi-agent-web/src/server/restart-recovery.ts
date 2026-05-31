import type { SessionLookup } from "./routes/sessions.js";
import type { WorkbenchEventStore } from "./workbench-event-store.js";
import { createRuntimeInterruptedWorkbenchEvent } from "./workbench-events.js";

export async function recordInterruptedSessionRuntimeEvents(options: {
	interruptedSessionIds: readonly string[];
	message: string;
	sessionLookup: SessionLookup;
	workbenchEventStore: WorkbenchEventStore;
}): Promise<void> {
	await Promise.all(
		options.interruptedSessionIds.map(async (sessionId) => {
			const found = await options.sessionLookup.findSession(sessionId);
			await options.workbenchEventStore.append(
				createRuntimeInterruptedWorkbenchEvent({
					sessionId,
					workspaceId: found?.workspace.id,
					message: options.message,
				}),
			);
		}),
	);
}
