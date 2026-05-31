import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { recordInterruptedSessionRuntimeEvents } from "../src/server/restart-recovery.js";
import type { SessionLookup } from "../src/server/routes/sessions.js";
import { WorkbenchEventStore } from "../src/server/workbench-event-store.js";
import type { SessionSummary, Workspace } from "../src/shared/types.js";

describe("restart recovery", () => {
	it("records interrupted runtime sessions as workbench error events", async () => {
		const dir = await mkdtemp(join(tmpdir(), "pi-agent-web-restart-recovery-"));
		const store = new WorkbenchEventStore(join(dir, "events.jsonl"));
		const workspace: Workspace = {
			id: "workspace-1",
			projectId: "project-1",
			name: "Workspace",
			path: dir,
			isGit: false,
			isWorktree: false,
		};
		const session: SessionSummary = {
			id: "session-1",
			workspaceId: workspace.id,
			title: "Interrupted",
			path: join(dir, "session.jsonl"),
			status: "error",
			updatedAt: new Date(0).toISOString(),
			archived: false,
		};
		const sessionLookup: SessionLookup = {
			findSession: async (sessionId) => (sessionId === session.id ? { session, workspace } : undefined),
			findSessionInWorkspace: async () => undefined,
		};

		await recordInterruptedSessionRuntimeEvents({
			interruptedSessionIds: [session.id],
			message: "Session runtime was interrupted by server restart",
			sessionLookup,
			workbenchEventStore: store,
		});

		await expect(store.list({ workspaceId: workspace.id })).resolves.toEqual([
			expect.objectContaining({
				type: "error",
				title: "runtime interrupted",
				detail: "Session runtime was interrupted by server restart",
				workspaceId: workspace.id,
				sessionId: session.id,
			}),
		]);
	});
});
