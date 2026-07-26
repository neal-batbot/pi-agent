import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ArchiveStore } from "../src/server/archive-store.js";
import { runSessionLifecycleAction } from "../src/server/session-lifecycle-actions.js";
import { SessionMetadataStore } from "../src/server/session-metadata-store.js";
import { WorkbenchEventStore } from "../src/server/workbench-event-store.js";
import type { SessionDaemon } from "../src/sessiond/session-daemon.js";
import type { SessionSummary, Workspace } from "../src/shared/types.js";

describe("session lifecycle actions", () => {
	it("aborts sessions and clears active prompt metadata", async () => {
		const fixture = await createFixture();
		await fixture.metadata.setStreamingPrompt(fixture.session.id, "run checks");
		const calls: string[] = [];
		const daemon = { abort: async (sessionId: string) => calls.push(sessionId) } as unknown as SessionDaemon;

		await expect(
			runSessionLifecycleAction({ ...fixture, sessionMetadataStore: fixture.metadata, action: "abort", daemon }),
		).resolves.toEqual({ status: "completed" });

		expect(calls).toEqual([fixture.session.id]);
		await expect(fixture.metadata.getStatus(fixture.session.id)).resolves.toBe("idle");
		await expect(fixture.events.list({ sessionIds: [fixture.session.id] })).resolves.toEqual([
			expect.objectContaining({ title: "Session abort", type: "message" }),
		]);
	});

	it("records daemon action failures without changing session metadata", async () => {
		const fixture = await createFixture();
		await fixture.metadata.setStatus(fixture.session.id, "streaming");
		const daemon = {
			stop: async () => {
				throw new Error("daemon unavailable");
			},
		} as unknown as SessionDaemon;

		await expect(
			runSessionLifecycleAction({ ...fixture, sessionMetadataStore: fixture.metadata, action: "stop", daemon }),
		).resolves.toEqual({
			status: "failed",
			action: "stop",
			error: "daemon unavailable",
			sessionId: fixture.session.id,
		});
		await expect(fixture.metadata.getStatus(fixture.session.id)).resolves.toBe("streaming");
		await expect(fixture.events.list({ sessionIds: [fixture.session.id] })).resolves.toEqual([
			expect.objectContaining({ title: "Session stop failed", type: "error", detail: "daemon unavailable" }),
		]);
	});

	it("archives and restores sessions with audit events", async () => {
		const fixture = await createFixture();
		const daemon = {} as unknown as SessionDaemon;

		await runSessionLifecycleAction({
			...fixture,
			sessionMetadataStore: fixture.metadata,
			action: "archive",
			daemon,
		});
		await expect(fixture.archiveStore.list()).resolves.toEqual(new Set([fixture.session.id]));

		await runSessionLifecycleAction({
			...fixture,
			sessionMetadataStore: fixture.metadata,
			action: "restore",
			daemon,
		});
		await expect(fixture.archiveStore.list()).resolves.toEqual(new Set());
		await expect(fixture.events.list({ sessionIds: [fixture.session.id] })).resolves.toEqual([
			expect.objectContaining({ title: "Session restore" }),
			expect.objectContaining({ title: "Session archive" }),
		]);
	});
});

async function createFixture(): Promise<{
	archiveStore: ArchiveStore;
	events: WorkbenchEventStore;
	session: SessionSummary;
	sessionId: string;
	metadata: SessionMetadataStore;
	workspace: Workspace;
	workbenchEventStore: WorkbenchEventStore;
}> {
	const dataDir = await mkdtemp(join(tmpdir(), "pi-agent-web-session-lifecycle-actions-"));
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
	const events = new WorkbenchEventStore(join(dataDir, "events.jsonl"));
	return {
		archiveStore: new ArchiveStore(join(dataDir, "archive.json")),
		events,
		session,
		sessionId: session.id,
		metadata: new SessionMetadataStore(join(dataDir, "session-metadata.json")),
		workspace,
		workbenchEventStore: events,
	};
}
