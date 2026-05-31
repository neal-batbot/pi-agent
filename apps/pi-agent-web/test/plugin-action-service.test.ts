import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { executeTrustedPromptPluginAction } from "../src/server/plugin-action-service.js";
import type { SessionLookup } from "../src/server/routes/sessions.js";
import { SessionMetadataStore } from "../src/server/session-metadata-store.js";
import { WorkbenchEventStore } from "../src/server/workbench-event-store.js";
import type { SessionDaemon } from "../src/sessiond/session-daemon.js";
import type { PluginAction, SessionSummary, Workspace } from "../src/shared/types.js";

describe("plugin action service", () => {
	it("restores model, audits, and enqueues trusted prompt actions", async () => {
		const fixture = await createFixture();
		const prompts: string[] = [];
		const daemon = {
			setModel: async () => {},
			enqueuePrompt: async (_session: SessionSummary, _workspace: Workspace, prompt: string) => {
				prompts.push(prompt);
			},
		} as unknown as SessionDaemon;

		await expect(
			executeTrustedPromptPluginAction({
				action: createAction(),
				actionId: "summarize",
				pluginId: "assistant",
				sessionId: fixture.session.id,
				sessionLookup: fixture.sessionLookup,
				sessionMetadataStore: fixture.metadata,
				workbenchEventStore: fixture.events,
				daemon,
			}),
		).resolves.toEqual({ status: "completed", sessionId: fixture.session.id });

		expect(prompts).toEqual(["Summarize the current session."]);
		await expect(fixture.metadata.getStatus(fixture.session.id)).resolves.toBe("streaming");
		await expect(fixture.events.list({ sessionIds: [fixture.session.id] })).resolves.toEqual([
			expect.objectContaining({ type: "plugin", title: "assistant/summarize" }),
		]);
	});

	it("records failures as plugin action errors", async () => {
		const fixture = await createFixture();
		const daemon = {
			setModel: async () => {},
			enqueuePrompt: async () => {
				throw new Error("daemon unavailable");
			},
		} as unknown as SessionDaemon;

		await expect(
			executeTrustedPromptPluginAction({
				action: createAction(),
				actionId: "summarize",
				pluginId: "assistant",
				sessionId: fixture.session.id,
				sessionLookup: fixture.sessionLookup,
				sessionMetadataStore: fixture.metadata,
				workbenchEventStore: fixture.events,
				daemon,
			}),
		).resolves.toEqual({
			status: "failed",
			error: "daemon unavailable",
			pluginId: "assistant",
			actionId: "summarize",
			sessionId: fixture.session.id,
		});
		await expect(fixture.metadata.getStatus(fixture.session.id)).resolves.toBe("error");
		await expect(fixture.events.list({ sessionIds: [fixture.session.id] })).resolves.toEqual([
			expect.objectContaining({
				type: "error",
				title: "assistant/summarize",
				detail: "plugin:assistant:action:summarize:error:daemon unavailable",
			}),
			expect.objectContaining({
				type: "plugin",
				title: "assistant/summarize",
				detail: "plugin:assistant:action:summarize",
			}),
		]);
	});
});

async function createFixture(): Promise<{
	events: WorkbenchEventStore;
	metadata: SessionMetadataStore;
	session: SessionSummary;
	sessionLookup: SessionLookup;
	workspace: Workspace;
}> {
	const dataDir = await mkdtemp(join(tmpdir(), "pi-agent-web-plugin-action-service-"));
	const workspace: Workspace = {
		id: "workspace-1",
		projectId: "project-1",
		name: "Workspace",
		path: dataDir,
		isGit: false,
		isWorktree: false,
	};
	const session: SessionSummary = {
		id: "session-1",
		workspaceId: workspace.id,
		title: "Session",
		path: join(dataDir, "session.jsonl"),
		status: "idle",
		updatedAt: new Date(0).toISOString(),
		archived: false,
	};
	return {
		events: new WorkbenchEventStore(join(dataDir, "events.jsonl")),
		metadata: new SessionMetadataStore(join(dataDir, "session-metadata.json")),
		session,
		workspace,
		sessionLookup: {
			findSession: async (sessionId) => (sessionId === session.id ? { session, workspace } : undefined),
			findSessionInWorkspace: async () => undefined,
		},
	};
}

function createAction(): PluginAction {
	return {
		id: "summarize",
		title: "Summarize",
		placement: "session",
		trustLevel: "trusted",
		permissions: ["readSession", "runSessionPrompt"],
		prompt: "Summarize the current session.",
	};
}
