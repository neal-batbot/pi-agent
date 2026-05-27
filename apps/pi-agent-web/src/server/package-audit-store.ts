import { appendFile, mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { WorkbenchEvent } from "../shared/types.js";

export class PackageAuditStore {
	readonly #file: string;

	constructor(file: string) {
		this.#file = file;
	}

	async append(event: WorkbenchEvent): Promise<void> {
		await mkdir(dirname(this.#file), { recursive: true });
		await appendFile(this.#file, `${JSON.stringify(event)}\n`, "utf8");
	}

	async list(limit = 100): Promise<WorkbenchEvent[]> {
		let content = "";
		try {
			content = await readFile(this.#file, "utf8");
		} catch (error) {
			if (isNodeError(error) && error.code === "ENOENT") return [];
			throw error;
		}
		return content
			.split("\n")
			.filter(Boolean)
			.map((line) => JSON.parse(line) as WorkbenchEvent)
			.slice(-limit)
			.reverse();
	}
}

function isNodeError(error: unknown): error is Error & { code: string } {
	return error instanceof Error && "code" in error && typeof error.code === "string";
}
