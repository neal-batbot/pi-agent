import type { WorkbenchEvent } from "../shared/types.js";
import type { ActivityFilter } from "./workbench-event-view.js";

export function filterWorkbenchEvents(events: WorkbenchEvent[], filter: ActivityFilter): WorkbenchEvent[] {
	if (filter === "all") return events;
	if (filter === "messages") return events.filter((event) => event.type === "message");
	if (filter === "tools") return events.filter((event) => event.type === "tool");
	if (filter === "files") return events.filter((event) => event.type === "file");
	if (filter === "terminal") return events.filter((event) => event.type === "terminal");
	if (filter === "packages") return events.filter((event) => event.type === "package");
	if (filter === "artifacts") return events.filter((event) => event.type === "artifact");
	if (filter === "plugins") return events.filter((event) => event.type === "plugin");
	if (filter === "errors") return events.filter((event) => event.type === "error");
	return [];
}
