import type { WorkbenchEvent } from "../shared/types.js";
import type { ActivityFilter } from "./workbench-event-view.js";

export type WorkbenchActionResult =
	| { event: WorkbenchEvent; status: "completed" }
	| { auditTitle: string; message: string; status: "failed" }
	| { message: string; status: "blocked" };

export interface WorkbenchActionState {
	activityFilter: ActivityFilter;
	error: string;
	events: WorkbenchEvent[];
}

export interface WorkbenchActionAudit {
	message: string;
	title: string;
}

export interface WorkbenchActionStateResult extends WorkbenchActionState {
	audit?: WorkbenchActionAudit;
}

export function applyWorkbenchActionResult(options: {
	currentActivityFilter: ActivityFilter;
	events: readonly WorkbenchEvent[];
	result: WorkbenchActionResult;
}): WorkbenchActionStateResult {
	if (options.result.status === "completed") {
		return {
			events: [options.result.event, ...options.events].slice(0, 80),
			activityFilter: "plugins",
			error: "",
		};
	}
	if (options.result.status === "failed") {
		return {
			events: [...options.events],
			activityFilter: "errors",
			error: options.result.message,
			audit: {
				title: options.result.auditTitle,
				message: options.result.message,
			},
		};
	}
	return {
		events: [...options.events],
		activityFilter: options.currentActivityFilter,
		error: options.result.message,
	};
}
