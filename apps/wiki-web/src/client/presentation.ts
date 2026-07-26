import type { RunState, ToolActivity } from "./run-state.js";

export function showStreamingCursor(run: Pick<RunState, "streaming" | "answer">): boolean {
	return run.streaming && run.answer.length > 0;
}

export interface ToolCardPresentation {
	readonly status: string;
	readonly inputLabel: string;
	readonly output: string;
	readonly truncated: boolean;
}

export function toolCardPresentation(tool: ToolActivity): ToolCardPresentation {
	const status = tool.status === "running" ? "运行中" : tool.status === "ok" ? "完成" : "失败";
	const inputLabel =
		tool.tool === "bash"
			? "命令"
			: tool.tool === "read"
				? "路径与窗口"
				: tool.tool === "write" || tool.tool === "edit"
					? "目标与摘要"
					: "输入";

	return {
		status,
		inputLabel,
		output: tool.outputPreview || (tool.status === "running" ? "等待输出" : "无输出"),
		truncated: tool.truncated === true || tool.outputTruncated === true,
	};
}

export interface ToolTracePresentation {
	readonly defaultOpen: boolean;
	readonly summary: string;
	readonly tools: readonly ToolActivity[];
}

export function toolTracePresentation(tools: readonly ToolActivity[], streaming: boolean): ToolTracePresentation {
	return {
		defaultOpen: streaming,
		summary: `调查过程 · ${tools.length} 步`,
		tools,
	};
}
