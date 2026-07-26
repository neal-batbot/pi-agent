import { describe, expect, it } from "vitest";
import { showStreamingCursor, toolCardPresentation, toolTracePresentation } from "../src/client/presentation.js";
import type { ToolActivity } from "../src/client/run-state.js";

describe("streaming cursor", () => {
	it("stays hidden while the Agent is only running tools", () => {
		expect(showStreamingCursor({ streaming: true, answer: "" })).toBe(false);
	});

	it("follows visible answer text while it streams", () => {
		expect(showStreamingCursor({ streaming: true, answer: "已经找到相关文件" })).toBe(true);
		expect(showStreamingCursor({ streaming: false, answer: "已经完成" })).toBe(false);
	});
});

describe("tool card presentation", () => {
	it("describes tool state and empty output in text", () => {
		expect(
			toolCardPresentation({
				toolCallId: "call-running",
				tool: "read",
				argsSummary: "/corpus/manual.md",
				displayInput: "/corpus/manual.md · offset 40, limit 20",
				status: "running",
			}),
		).toMatchObject({
			status: "运行中",
			inputLabel: "路径与窗口",
			output: "等待输出",
		});

		expect(
			toolCardPresentation({
				toolCallId: "call-complete",
				tool: "bash",
				argsSummary: "pwd",
				displayInput: "pwd",
				status: "ok",
				outputPreview: "",
				outputTruncated: true,
			}),
		).toMatchObject({
			status: "完成",
			inputLabel: "命令",
			output: "无输出",
			truncated: true,
		});
	});
});

describe("tool trace presentation", () => {
	it("defaults open while the turn is running and closed after it completes", () => {
		expect(toolTracePresentation([], true).defaultOpen).toBe(true);
		expect(toolTracePresentation([], false).defaultOpen).toBe(false);
	});

	it("summarizes every investigation step without filtering or reordering tools", () => {
		const tools: readonly ToolActivity[] = [
			{
				toolCallId: "call-1",
				tool: "search",
				argsSummary: "关键词",
				displayInput: "关键词",
				status: "ok",
			},
			{
				toolCallId: "call-2",
				tool: "read",
				argsSummary: "manual.md",
				displayInput: "manual.md",
				status: "running",
			},
		];

		const presentation = toolTracePresentation(tools, true);

		expect(presentation.summary).toBe("调查过程 · 2 步");
		expect(presentation.tools).toBe(tools);
		expect(presentation.tools.map((tool) => tool.toolCallId)).toEqual(["call-1", "call-2"]);
	});
});
