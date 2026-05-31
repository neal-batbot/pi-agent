import { describe, expect, it } from "vitest";
import { createHealthResponse } from "../src/server/health.js";
import { PackageJobStore } from "../src/server/package-jobs.js";
import type { ModelSummary } from "../src/shared/types.js";

describe("health response", () => {
	it("reports non-sensitive control plane readiness state", async () => {
		const packageJobStore = new PackageJobStore(() => "2026-05-31T00:00:00.000Z");
		await packageJobStore.create({ action: "install", source: "npm:pi-subagents", scope: "project" });

		const response = await createHealthResponse({
			models: [
				createModel("openai-codex", "gpt-5.3-codex", true),
				createModel("anthropic", "claude-3-5-haiku-20241022", false),
			],
			now: () => "2026-05-31T01:02:03.000Z",
			packageJobStore,
			runtime: { getRuntimeCount: () => 2 },
		});

		expect(response).toEqual({
			service: "pi-agent-web",
			status: "ok",
			timestamp: "2026-05-31T01:02:03.000Z",
			issues: [],
			models: { total: 2, configured: 1 },
			sessiond: { activeRuntimes: 2 },
			packages: { jobs: 1 },
		});
		expect(JSON.stringify(response)).not.toContain("/Users/");
		expect(JSON.stringify(response)).not.toContain("PI_AGENT_WEB_DATA_DIR");
	});

	it("reports degraded readiness when no configured models are available", async () => {
		const response = await createHealthResponse({
			models: [createModel("openai-codex", "gpt-5.3-codex", false)],
			now: () => "2026-05-31T01:02:03.000Z",
			packageJobStore: new PackageJobStore(() => "2026-05-31T00:00:00.000Z"),
			runtime: { getRuntimeCount: () => 0 },
		});

		expect(response).toMatchObject({
			status: "degraded",
			issues: ["No configured models are available for new sessions."],
			models: { total: 1, configured: 0 },
		});
	});

	it("reports degraded readiness when package jobs have failed", async () => {
		const packageJobStore = new PackageJobStore(() => "2026-05-31T00:00:00.000Z");
		const job = await packageJobStore.create({ action: "install", source: "npm:pi-subagents", scope: "project" });
		await packageJobStore.fail(job.id, "install failed");

		const response = await createHealthResponse({
			models: [createModel("openai-codex", "gpt-5.3-codex", true)],
			now: () => "2026-05-31T01:02:03.000Z",
			packageJobStore,
			runtime: { getRuntimeCount: () => 0 },
		});

		expect(response).toMatchObject({
			status: "degraded",
			issues: ["One or more package jobs have failed."],
			packages: { jobs: 1 },
		});
	});
});

function createModel(provider: string, id: string, configured: boolean): ModelSummary {
	return {
		provider,
		id,
		name: id,
		contextWindow: 128000,
		maxTokens: 4096,
		reasoning: false,
		supportsImages: false,
		configured,
	};
}
