import { createHash, randomUUID } from "node:crypto";

export function nowIso(): string {
	return new Date().toISOString();
}

export function makeId(): string {
	return randomUUID();
}

export function parseDateArg(value: string): Date {
	const parsed = new Date(value);
	if (Number.isNaN(parsed.valueOf())) {
		throw new Error(`Invalid date: ${value}. Expected format like 2026-05-13`);
	}
	return parsed;
}

export function toJson(value: unknown): string {
	return JSON.stringify(value);
}

export function safeJsonParse(line: string): unknown | undefined {
	try {
		return JSON.parse(line);
	} catch {
		return undefined;
	}
}

export function shortHash(input: string): string {
	return createHash("sha256").update(input).digest("hex").slice(0, 16);
}
