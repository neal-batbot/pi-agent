import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { ModelSelection, SessionStatus } from "../shared/types.js";

interface SessionMetadataRecord {
	model?: ModelSelection;
	status?: SessionStatus;
	error?: string;
	activePrompt?: string;
	interruptedPrompt?: string;
	updatedAt: string;
}

interface SessionMetadataFile {
	sessions?: Record<string, SessionMetadataRecord>;
}

export class SessionMetadataStore {
	constructor(private readonly filePath: string) {}

	async getModel(sessionId: string): Promise<ModelSelection | undefined> {
		return (await this.read()).sessions?.[sessionId]?.model;
	}

	async getStatus(sessionId: string): Promise<SessionStatus | undefined> {
		return (await this.read()).sessions?.[sessionId]?.status;
	}

	async getError(sessionId: string): Promise<string | undefined> {
		return (await this.read()).sessions?.[sessionId]?.error;
	}

	async getUpdatedAt(sessionId: string): Promise<string | undefined> {
		return (await this.read()).sessions?.[sessionId]?.updatedAt;
	}

	async getInterruptedPrompt(sessionId: string): Promise<string | undefined> {
		return (await this.read()).sessions?.[sessionId]?.interruptedPrompt;
	}

	async setModel(sessionId: string, model: ModelSelection): Promise<void> {
		await this.update(sessionId, { model });
	}

	async setStatus(sessionId: string, status: SessionStatus): Promise<void> {
		await this.update(sessionId, { status, error: undefined });
	}

	async setStreamingPrompt(sessionId: string, prompt: string): Promise<void> {
		await this.update(sessionId, {
			status: "streaming",
			error: undefined,
			activePrompt: prompt,
			interruptedPrompt: undefined,
		});
	}

	async clearActivePrompt(sessionId: string): Promise<void> {
		await this.update(sessionId, { activePrompt: undefined });
	}

	async clearInterruptedPrompt(sessionId: string): Promise<void> {
		await this.update(sessionId, { interruptedPrompt: undefined });
	}

	async markInterruptedStreamingSessions(
		error = "Session runtime was interrupted by server restart",
	): Promise<string[]> {
		const file = await this.read();
		const sessions = file.sessions ?? {};
		const interruptedSessionIds = Object.entries(sessions)
			.filter(([, record]) => record.status === "streaming")
			.map(([sessionId]) => sessionId);
		if (interruptedSessionIds.length === 0) return [];
		const updatedAt = new Date().toISOString();
		await this.write({
			sessions: Object.fromEntries(
				Object.entries(sessions).map(([sessionId, record]) => [
					sessionId,
					interruptedSessionIds.includes(sessionId)
						? {
								...record,
								status: "error" as const,
								error,
								activePrompt: undefined,
								interruptedPrompt: record.activePrompt,
								updatedAt,
							}
						: record,
				]),
			),
		});
		return interruptedSessionIds;
	}

	private async update(sessionId: string, patch: Partial<SessionMetadataRecord>): Promise<void> {
		const file = await this.read();
		const current = file.sessions?.[sessionId];
		const next: SessionMetadataRecord = {
			...current,
			...patch,
			updatedAt: new Date().toISOString(),
		};
		if (patch.status && patch.status !== "error") delete next.error;
		if (Object.hasOwn(patch, "error")) next.error = patch.error;
		if (Object.hasOwn(patch, "activePrompt")) next.activePrompt = patch.activePrompt;
		if (Object.hasOwn(patch, "interruptedPrompt")) next.interruptedPrompt = patch.interruptedPrompt;
		await this.write({
			sessions: {
				...(file.sessions ?? {}),
				[sessionId]: next,
			},
		});
	}

	private async read(): Promise<SessionMetadataFile> {
		try {
			const parsed = JSON.parse(await readFile(this.filePath, "utf8")) as unknown;
			if (!isRecord(parsed)) return {};
			const sessions = isRecord(parsed.sessions) ? parsed.sessions : undefined;
			return { sessions: sessions ? readSessionRecords(sessions) : undefined };
		} catch {
			return {};
		}
	}

	private async write(file: SessionMetadataFile): Promise<void> {
		await mkdir(dirname(this.filePath), { recursive: true });
		await writeFile(this.filePath, `${JSON.stringify(file, null, "\t")}\n`);
	}
}

function readSessionRecords(value: Record<string, unknown>): Record<string, SessionMetadataRecord> {
	const records: Record<string, SessionMetadataRecord> = {};
	for (const [sessionId, record] of Object.entries(value)) {
		if (!isRecord(record)) continue;
		const model = readModelSelection(record.model);
		const status = readSessionStatus(record.status);
		const error = typeof record.error === "string" && record.error.trim() ? record.error : undefined;
		const activePrompt =
			typeof record.activePrompt === "string" && record.activePrompt.trim() ? record.activePrompt : undefined;
		const interruptedPrompt =
			typeof record.interruptedPrompt === "string" && record.interruptedPrompt.trim()
				? record.interruptedPrompt
				: undefined;
		const updatedAt = typeof record.updatedAt === "string" ? record.updatedAt : new Date(0).toISOString();
		if (model || status || error || activePrompt || interruptedPrompt) {
			records[sessionId] = { model, status, error, activePrompt, interruptedPrompt, updatedAt };
		}
	}
	return records;
}

function readModelSelection(value: unknown): ModelSelection | undefined {
	if (!isRecord(value)) return undefined;
	if (typeof value.provider !== "string" || typeof value.id !== "string") return undefined;
	if (!value.provider.trim() || !value.id.trim()) return undefined;
	return { provider: value.provider, id: value.id };
}

function readSessionStatus(value: unknown): SessionStatus | undefined {
	if (value === "idle" || value === "streaming" || value === "stopped" || value === "error") return value;
	return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}
