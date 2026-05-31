import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SessionMetadataStore } from "../src/server/session-metadata-store.js";
import { setSessionModel } from "../src/server/session-model-actions.js";
import type { SessionDaemon } from "../src/sessiond/session-daemon.js";
import type { ModelSelection, ModelSummary } from "../src/shared/types.js";

describe("session model actions", () => {
	it("rejects invalid model selections before mutating daemon or metadata", async () => {
		const fixture = await createFixture();
		const calls: string[] = [];
		const daemon = {
			setModel: async () => {
				calls.push("setModel");
			},
		} as unknown as SessionDaemon;

		await expect(
			setSessionModel({
				body: { provider: "", id: "missing" },
				daemon,
				models: [createModel()],
				sessionId: "session-1",
				sessionMetadataStore: fixture.metadata,
			}),
		).resolves.toEqual({ status: "invalid", error: "Invalid model selection" });

		expect(calls).toEqual([]);
		await expect(fixture.metadata.getModel("session-1")).resolves.toBeUndefined();
	});

	it("does not persist selections that fail in the daemon", async () => {
		const fixture = await createFixture();
		const daemon = {
			setModel: async () => {
				throw new Error("daemon unavailable");
			},
		} as unknown as SessionDaemon;

		await expect(
			setSessionModel({
				body: { provider: "openai", id: "gpt-5.2-codex" },
				daemon,
				models: [createModel()],
				sessionId: "session-1",
				sessionMetadataStore: fixture.metadata,
			}),
		).resolves.toEqual({ status: "failed", error: "daemon unavailable", sessionId: "session-1" });
		await expect(fixture.metadata.getModel("session-1")).resolves.toBeUndefined();
	});

	it("sets daemon and metadata model after validation", async () => {
		const fixture = await createFixture();
		const calls: ModelSelection[] = [];
		const daemon = {
			setModel: async (_sessionId: string, selection: ModelSelection) => {
				calls.push(selection);
			},
		} as unknown as SessionDaemon;

		await expect(
			setSessionModel({
				body: { provider: "openai", id: "gpt-5.2-codex" },
				daemon,
				models: [createModel()],
				sessionId: "session-1",
				sessionMetadataStore: fixture.metadata,
			}),
		).resolves.toEqual({ status: "completed" });
		expect(calls).toEqual([{ provider: "openai", id: "gpt-5.2-codex" }]);
		await expect(fixture.metadata.getModel("session-1")).resolves.toEqual({
			provider: "openai",
			id: "gpt-5.2-codex",
		});
	});
});

async function createFixture(): Promise<{ metadata: SessionMetadataStore }> {
	const dataDir = await mkdtemp(join(tmpdir(), "pi-agent-web-session-model-actions-"));
	return { metadata: new SessionMetadataStore(join(dataDir, "session-metadata.json")) };
}

function createModel(): ModelSummary {
	return {
		provider: "openai",
		id: "gpt-5.2-codex",
		name: "GPT-5.2 Codex",
		contextWindow: 200_000,
		maxTokens: 8_192,
		reasoning: true,
		supportsImages: true,
		configured: true,
	};
}
