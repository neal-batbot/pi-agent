import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

interface ArchiveFile {
	sessions: string[];
}

async function readArchiveFile(path: string): Promise<ArchiveFile> {
	try {
		const parsed = JSON.parse(await readFile(path, "utf8")) as Partial<ArchiveFile>;
		return { sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [] };
	} catch (error) {
		if (error instanceof Error && "code" in error && error.code === "ENOENT") {
			return { sessions: [] };
		}
		throw error;
	}
}

export class ArchiveStore {
	private readonly filePath: string;

	constructor(filePath: string) {
		this.filePath = filePath;
	}

	async list(): Promise<Set<string>> {
		return new Set((await readArchiveFile(this.filePath)).sessions);
	}

	async archive(sessionId: string): Promise<void> {
		const sessions = await this.list();
		sessions.add(sessionId);
		await this.write(sessions);
	}

	async restore(sessionId: string): Promise<void> {
		const sessions = await this.list();
		sessions.delete(sessionId);
		await this.write(sessions);
	}

	private async write(sessions: Set<string>): Promise<void> {
		await mkdir(dirname(this.filePath), { recursive: true });
		await writeFile(this.filePath, `${JSON.stringify({ sessions: [...sessions] }, null, 2)}\n`, "utf8");
	}
}
