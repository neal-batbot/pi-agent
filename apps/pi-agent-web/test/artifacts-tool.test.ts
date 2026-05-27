import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import { createArtifactsToolDefinition } from "../src/sessiond/artifacts-tool.js";

describe("artifacts tool bridge", () => {
	it("creates, reads, updates, rewrites, and deletes server-side artifacts", async () => {
		const tool = createArtifactsToolDefinition();
		const ctx = {} as ExtensionContext;

		await tool.execute(
			"call-1",
			{ command: "create", filename: "report.md", content: "# Report\n\nDraft" },
			undefined,
			undefined,
			ctx,
		);
		await tool.execute(
			"call-2",
			{ command: "update", filename: "report.md", old_str: "Draft", new_str: "Final" },
			undefined,
			undefined,
			ctx,
		);
		const getResult = await tool.execute(
			"call-3",
			{ command: "get", filename: "report.md" },
			undefined,
			undefined,
			ctx,
		);

		expect(getResult.content).toEqual([{ type: "text", text: "# Report\n\nFinal" }]);

		const rewriteResult = await tool.execute(
			"call-4",
			{ command: "rewrite", filename: "report.md", content: "Rewritten" },
			undefined,
			undefined,
			ctx,
		);
		expect(rewriteResult.content[0]).toEqual({ type: "text", text: "Rewrote file report.md" });

		const deleteResult = await tool.execute(
			"call-5",
			{ command: "delete", filename: "report.md" },
			undefined,
			undefined,
			ctx,
		);
		expect(deleteResult.content[0]).toEqual({ type: "text", text: "Deleted file report.md" });
	});

	it("reconstructs artifact state from persisted JSONL messages", async () => {
		const messages: AgentMessage[] = [
			{
				role: "assistant",
				content: [
					{
						type: "toolCall",
						id: "call-1",
						name: "artifacts",
						arguments: { command: "create", filename: "app.html", content: "<h1>Hello</h1>" },
					},
				],
				api: "unknown",
				provider: "unknown",
				model: "unknown",
				usage: {
					input: 0,
					output: 0,
					cacheRead: 0,
					cacheWrite: 0,
					totalTokens: 0,
					cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
				},
				stopReason: "toolUse",
				timestamp: 1,
			},
			{
				role: "toolResult",
				toolCallId: "call-1",
				toolName: "artifacts",
				content: [{ type: "text", text: "Created file app.html" }],
				isError: false,
				timestamp: 2,
			},
		];
		const tool = createArtifactsToolDefinition(messages);
		const result = await tool.execute(
			"call-2",
			{ command: "get", filename: "app.html" },
			undefined,
			undefined,
			{} as ExtensionContext,
		);

		expect(result.content).toEqual([{ type: "text", text: "<h1>Hello</h1>" }]);
	});
});
