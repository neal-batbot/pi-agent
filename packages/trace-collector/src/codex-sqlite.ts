import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export async function readSqliteJson(dbPath: string, query: string): Promise<Array<Record<string, unknown>>> {
	try {
		const { stdout } = await execFileAsync("sqlite3", ["-json", dbPath, query]);
		const text = stdout.trim();
		if (!text) return [];
		const data = JSON.parse(text) as Array<Record<string, unknown>>;
		return Array.isArray(data) ? data : [];
	} catch {
		return [];
	}
}
