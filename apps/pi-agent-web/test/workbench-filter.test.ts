import { describe, expect, it } from "vitest";
import { filterWorkbenchEvents } from "../src/client/workbench-filter.js";
import type { WorkbenchEvent } from "../src/shared/types.js";

describe("workbench event filters", () => {
	it("filters persisted workbench events for every timeline filter", () => {
		const events: WorkbenchEvent[] = [
			createWorkbenchEvent("message", "Prompt queued"),
			createWorkbenchEvent("tool", "Tool call"),
			createWorkbenchEvent("file", "write app.ts"),
			createWorkbenchEvent("terminal", "bash npm check"),
			createWorkbenchEvent("package", "Package install"),
			createWorkbenchEvent("plugin", "assistant/summarize"),
			createWorkbenchEvent("artifact", "create demo.html"),
			createWorkbenchEvent("error", "Runtime failed"),
		];

		expect(filterWorkbenchEvents(events, "all")).toHaveLength(8);
		expect(filterWorkbenchEvents(events, "messages")).toEqual([
			expect.objectContaining({ type: "message", title: "Prompt queued" }),
		]);
		expect(filterWorkbenchEvents(events, "tools")).toEqual([
			expect.objectContaining({ type: "tool", title: "Tool call" }),
		]);
		expect(filterWorkbenchEvents(events, "files")).toEqual([
			expect.objectContaining({ type: "file", title: "write app.ts" }),
		]);
		expect(filterWorkbenchEvents(events, "terminal")).toEqual([
			expect.objectContaining({ type: "terminal", title: "bash npm check" }),
		]);
		expect(filterWorkbenchEvents(events, "plugins")).toEqual([
			expect.objectContaining({ type: "plugin", title: "assistant/summarize" }),
		]);
		expect(filterWorkbenchEvents(events, "packages")).toEqual([
			expect.objectContaining({ type: "package", title: "Package install" }),
		]);
		expect(filterWorkbenchEvents(events, "artifacts")).toEqual([
			expect.objectContaining({ type: "artifact", title: "create demo.html" }),
		]);
		expect(filterWorkbenchEvents(events, "errors")).toEqual([
			expect.objectContaining({ type: "error", title: "Runtime failed" }),
		]);
	});
});

function createWorkbenchEvent(type: WorkbenchEvent["type"], title: string): WorkbenchEvent {
	return {
		id: `${type}-1`,
		type,
		title,
		detail: title,
		createdAt: new Date(0).toISOString(),
	};
}
