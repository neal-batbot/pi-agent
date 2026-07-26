import { appendFile, mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { WorkbenchEvent } from "../shared/types.js";

interface WorkbenchEventListOptions {
	limit?: number;
	workspaceId?: string;
	sessionIds?: readonly string[];
}

export class WorkbenchEventStore {
	readonly #file: string;

	constructor(file: string) {
		this.#file = file;
	}

	async append(event: WorkbenchEvent): Promise<void> {
		await mkdir(dirname(this.#file), { recursive: true });
		await appendFile(this.#file, `${JSON.stringify(event)}\n`, "utf8");
	}

	async list(options: WorkbenchEventListOptions = {}): Promise<WorkbenchEvent[]> {
		let content = "";
		try {
			content = await readFile(this.#file, "utf8");
		} catch (error) {
			if (isNodeError(error) && error.code === "ENOENT") return [];
			throw error;
		}
		const sessionIds = new Set(options.sessionIds ?? []);
		return content
			.split("\n")
			.filter(Boolean)
			.map(parseWorkbenchEventLine)
			.filter((event): event is WorkbenchEvent => Boolean(event))
			.filter((event) => {
				if (options.workspaceId && event.workspaceId === options.workspaceId) return true;
				if (sessionIds.size > 0 && event.sessionId && sessionIds.has(event.sessionId)) return true;
				return !options.workspaceId && sessionIds.size === 0;
			})
			.sort(compareWorkbenchEventsByTime)
			.slice(-(options.limit ?? 100))
			.reverse();
	}
}

function compareWorkbenchEventsByTime(left: WorkbenchEvent, right: WorkbenchEvent): number {
	const leftTime = Date.parse(left.createdAt);
	const rightTime = Date.parse(right.createdAt);
	if (Number.isNaN(leftTime) && Number.isNaN(rightTime)) return left.id.localeCompare(right.id);
	if (Number.isNaN(leftTime)) return -1;
	if (Number.isNaN(rightTime)) return 1;
	const time = leftTime - rightTime;
	return time === 0 ? left.id.localeCompare(right.id) : time;
}

function parseWorkbenchEventLine(line: string): WorkbenchEvent | undefined {
	try {
		const value = JSON.parse(line) as unknown;
		if (!isWorkbenchEvent(value)) return undefined;
		return value;
	} catch {
		return undefined;
	}
}

function isWorkbenchEvent(value: unknown): value is WorkbenchEvent {
	if (!isRecord(value)) return false;
	return (
		typeof value.id === "string" &&
		isWorkbenchEventType(value.type) &&
		typeof value.title === "string" &&
		typeof value.detail === "string" &&
		typeof value.createdAt === "string" &&
		(value.workspaceId === undefined || typeof value.workspaceId === "string") &&
		(value.sessionId === undefined || typeof value.sessionId === "string")
	);
}

function isWorkbenchEventType(value: unknown): value is WorkbenchEvent["type"] {
	return (
		value === "message" ||
		value === "tool" ||
		value === "file" ||
		value === "terminal" ||
		value === "artifact" ||
		value === "package" ||
		value === "plugin" ||
		value === "error"
	);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function isNodeError(error: unknown): error is Error & { code: string } {
	return error instanceof Error && "code" in error && typeof error.code === "string";
}
