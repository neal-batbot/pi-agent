import { describe, expect, it } from "vitest";
import { loadSelectedRemoteSession } from "../src/client/session-selection-client.js";
import type { ModelSummary, SessionHistoryResponse } from "../src/shared/types.js";

describe("session selection client", () => {
	it("skips remote session loading when no session is selected", async () => {
		await expect(
			loadSelectedRemoteSession({
				models: [],
				origin: "http://127.0.0.1:8505",
				selectedModelKey: "",
				sessionId: "",
				workspaceId: "workspace-1",
			}),
		).resolves.toEqual({ status: "skipped" });
	});

	it("hydrates history and creates a remote session facade for the selected session", async () => {
		const paths: string[] = [];
		const history: SessionHistoryResponse = {
			sessionId: "session-1",
			messages: [],
			status: "idle",
			thinkingLevel: "medium",
			interruptedPrompt: "continue this run",
			model: { provider: "openai", id: "gpt-5.3-codex" },
		};
		const remoteSession = { marker: "remote-session" };

		await expect(
			loadSelectedRemoteSession({
				models: [createModel()],
				origin: "http://127.0.0.1:8505",
				selectedModelKey: "anthropic/claude",
				sessionId: "session-1",
				workspaceId: "workspace/one",
				get: async (path) => {
					paths.push(path);
					return history;
				},
				createRemoteSession: (options) => {
					expect(options).toEqual({
						history,
						models: [createModel()],
						origin: "http://127.0.0.1:8505",
						sessionId: "session-1",
						workspaceId: "workspace/one",
					});
					return remoteSession as never;
				},
			}),
		).resolves.toEqual({
			status: "completed",
			interruptedPrompt: "continue this run",
			remoteSession,
			selectedModelKey: "openai/gpt-5.3-codex",
		});

		expect(paths).toEqual(["/api/workspaces/workspace%2Fone/sessions/session-1/history"]);
	});
});

function createModel(): ModelSummary {
	return {
		provider: "openai",
		id: "gpt-5.3-codex",
		name: "GPT Codex",
		contextWindow: 128_000,
		maxTokens: 16_000,
		reasoning: true,
		supportsImages: false,
		configured: true,
	};
}
