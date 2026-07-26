import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SessionMetadataStore } from "../src/server/session-metadata-store.js";

describe("SessionMetadataStore", () => {
	it("persists selected models for session restoration", async () => {
		const dir = await mkdtemp(join(tmpdir(), "pi-agent-web-session-metadata-"));
		const file = join(dir, "session-metadata.json");
		const store = new SessionMetadataStore(file);

		await store.setModel("session-1", { provider: "openai-codex", id: "gpt-5.3-codex" });
		await store.setStreamingPrompt("session-1", "continue the run");

		const restored = new SessionMetadataStore(file);
		await expect(restored.getModel("session-1")).resolves.toEqual({
			provider: "openai-codex",
			id: "gpt-5.3-codex",
		});
		await expect(restored.getStatus("session-1")).resolves.toBe("streaming");
		await expect(restored.getUpdatedAt("session-1")).resolves.toEqual(expect.any(String));
	});

	it("marks interrupted streaming sessions as errored after server restart", async () => {
		const dir = await mkdtemp(join(tmpdir(), "pi-agent-web-session-metadata-recovery-"));
		const file = join(dir, "session-metadata.json");
		const store = new SessionMetadataStore(file);

		await store.setStreamingPrompt("streaming-session", "continue after restart");
		await store.setStatus("idle-session", "idle");

		const restored = new SessionMetadataStore(file);
		await expect(restored.markInterruptedStreamingSessions("server restarted")).resolves.toEqual([
			"streaming-session",
		]);
		await expect(restored.getStatus("streaming-session")).resolves.toBe("error");
		await expect(restored.getError("streaming-session")).resolves.toBe("server restarted");
		await expect(restored.getInterruptedPrompt("streaming-session")).resolves.toBe("continue after restart");
		await expect(restored.getStatus("idle-session")).resolves.toBe("idle");
	});

	it("clears resumable prompt state after explicit recovery", async () => {
		const dir = await mkdtemp(join(tmpdir(), "pi-agent-web-session-metadata-resume-"));
		const file = join(dir, "session-metadata.json");
		const store = new SessionMetadataStore(file);

		await store.setStreamingPrompt("session-1", "resume me");
		await store.markInterruptedStreamingSessions("server restarted");
		await expect(store.getInterruptedPrompt("session-1")).resolves.toBe("resume me");

		await store.clearInterruptedPrompt("session-1");
		await expect(store.getInterruptedPrompt("session-1")).resolves.toBeUndefined();
	});
});
