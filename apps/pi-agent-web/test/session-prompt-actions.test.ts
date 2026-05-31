import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SessionMetadataStore } from "../src/server/session-metadata-store.js";
import { enqueueSessionPrompt, resumeInterruptedSessionPrompt } from "../src/server/session-prompt-actions.js";
import type { SessionDaemon } from "../src/sessiond/session-daemon.js";
import type { SessionSummary, Workspace } from "../src/shared/types.js";

describe("session prompt actions", () => {
	it("restores persisted model and marks prompt as streaming before enqueue", async () => {
		const fixture = await createFixture();
		await fixture.metadata.setModel(fixture.session.id, { provider: "openai", id: "gpt-5.2-codex" });
		const calls: string[] = [];
		const daemon = {
			setModel: async (_sessionId: string) => {
				calls.push("model");
			},
			enqueuePrompt: async (_session: SessionSummary, _workspace: Workspace, prompt: string) => {
				calls.push(`prompt:${prompt}`);
			},
		} as unknown as SessionDaemon;

		await expect(
			enqueueSessionPrompt({
				daemon,
				sessionMetadataStore: fixture.metadata,
				session: fixture.session,
				workspace: fixture.workspace,
				sessionId: fixture.session.id,
				prompt: "run checks",
			}),
		).resolves.toEqual({ status: "completed" });

		expect(calls).toEqual(["model", "prompt:run checks"]);
		await expect(fixture.metadata.getStatus(fixture.session.id)).resolves.toBe("streaming");
	});

	it("marks prompt actions failed and clears active prompt when enqueue fails", async () => {
		const fixture = await createFixture();
		const daemon = {
			setModel: async () => {},
			enqueuePrompt: async () => {
				throw new Error("daemon unavailable");
			},
		} as unknown as SessionDaemon;

		await expect(
			enqueueSessionPrompt({
				daemon,
				sessionMetadataStore: fixture.metadata,
				session: fixture.session,
				workspace: fixture.workspace,
				sessionId: fixture.session.id,
				prompt: "run checks",
			}),
		).resolves.toEqual({ status: "failed", error: "daemon unavailable", sessionId: fixture.session.id });
		await expect(fixture.metadata.getStatus(fixture.session.id)).resolves.toBe("error");
	});

	it("resumes interrupted prompts and rejects missing resumable prompt", async () => {
		const fixture = await createFixture();
		const prompts: string[] = [];
		const daemon = {
			setModel: async () => {},
			enqueuePrompt: async (_session: SessionSummary, _workspace: Workspace, prompt: string) => {
				prompts.push(prompt);
			},
		} as unknown as SessionDaemon;

		await expect(
			resumeInterruptedSessionPrompt({
				daemon,
				sessionMetadataStore: fixture.metadata,
				session: fixture.session,
				workspace: fixture.workspace,
				sessionId: fixture.session.id,
			}),
		).resolves.toEqual({
			status: "rejected",
			error: "No interrupted prompt is available to resume",
			sessionId: fixture.session.id,
		});

		await fixture.metadata.setStreamingPrompt(fixture.session.id, "continue");
		await fixture.metadata.markInterruptedStreamingSessions();
		await expect(
			resumeInterruptedSessionPrompt({
				daemon,
				sessionMetadataStore: fixture.metadata,
				session: fixture.session,
				workspace: fixture.workspace,
				sessionId: fixture.session.id,
			}),
		).resolves.toEqual({ status: "completed" });
		expect(prompts).toEqual(["continue"]);
		await expect(fixture.metadata.getInterruptedPrompt(fixture.session.id)).resolves.toBeUndefined();
	});
});

async function createFixture(): Promise<{
	metadata: SessionMetadataStore;
	session: SessionSummary;
	workspace: Workspace;
}> {
	const dataDir = await mkdtemp(join(tmpdir(), "pi-agent-web-session-prompt-actions-"));
	const workspace: Workspace = {
		id: "workspace-1",
		projectId: "project-1",
		name: "Workspace",
		path: dataDir,
		isGit: false,
		isWorktree: false,
	};
	return {
		metadata: new SessionMetadataStore(join(dataDir, "session-metadata.json")),
		workspace,
		session: {
			id: "session-1",
			workspaceId: workspace.id,
			title: "Session",
			path: join(dataDir, "session.jsonl"),
			status: "idle",
			updatedAt: new Date(0).toISOString(),
			archived: false,
		},
	};
}
