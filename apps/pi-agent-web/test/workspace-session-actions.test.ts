import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ArchiveStore } from "../src/server/archive-store.js";
import { SessionMetadataStore } from "../src/server/session-metadata-store.js";
import { createWorkspaceSession, listWorkspaceSessions } from "../src/server/workspace-session-actions.js";
import type { SessionDaemon } from "../src/sessiond/session-daemon.js";
import type { Workspace } from "../src/shared/types.js";

describe("workspace session actions", () => {
	it("creates and lists workspace sessions with persisted metadata overlays", async () => {
		const fixture = await createFixture();
		const daemon = { getStatus: () => "idle" } as unknown as SessionDaemon;

		const session = await createWorkspaceSession({
			workspace: fixture.workspace,
			archiveStore: fixture.archiveStore,
			title: "Agent run",
		});
		await fixture.metadata.setModel(session.id, { provider: "openai", id: "gpt-5.2-codex" });
		await fixture.metadata.setStatus(session.id, "stopped");
		await fixture.archiveStore.archive(session.id);

		await expect(
			listWorkspaceSessions({
				workspace: fixture.workspace,
				archiveStore: fixture.archiveStore,
				daemon,
				sessionMetadataStore: fixture.metadata,
			}),
		).resolves.toEqual([
			expect.objectContaining({
				id: session.id,
				title: "Agent run",
				status: "stopped",
				model: "openai/gpt-5.2-codex",
				archived: true,
			}),
		]);
	});

	it("prefers live daemon status over persisted idle fallback", async () => {
		const fixture = await createFixture();
		const session = await createWorkspaceSession({
			workspace: fixture.workspace,
			archiveStore: fixture.archiveStore,
			title: "Streaming run",
		});
		await fixture.metadata.setStatus(session.id, "stopped");
		const daemon = { getStatus: () => "streaming" } as unknown as SessionDaemon;

		await expect(
			listWorkspaceSessions({
				workspace: fixture.workspace,
				archiveStore: fixture.archiveStore,
				daemon,
				sessionMetadataStore: fixture.metadata,
			}),
		).resolves.toEqual([expect.objectContaining({ id: session.id, status: "streaming" })]);
	});
});

async function createFixture(): Promise<{
	archiveStore: ArchiveStore;
	metadata: SessionMetadataStore;
	workspace: Workspace;
}> {
	const dataDir = await mkdtemp(join(tmpdir(), "pi-agent-web-workspace-session-actions-"));
	await mkdir(dataDir, { recursive: true });
	return {
		archiveStore: new ArchiveStore(join(dataDir, "archive.json")),
		metadata: new SessionMetadataStore(join(dataDir, "session-metadata.json")),
		workspace: {
			id: "workspace-1",
			projectId: "project-1",
			name: "Workspace",
			path: dataDir,
			isGit: false,
			isWorktree: false,
		},
	};
}
