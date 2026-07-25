import { randomBytes } from "node:crypto";

const UUID_V7_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/**
 * Time-ordered UUIDv7 primary keys.
 *
 * Chosen over auto-increment integers so identifiers stay stable when the store
 * migrates from SQLite to PostgreSQL, and over UUIDv4 so index locality and
 * chronological ordering survive without a separate sort column.
 */
export function newId(now: number = Date.now()): string {
	const bytes = randomBytes(16);
	const timestamp = BigInt(now);
	bytes[0] = Number((timestamp >> 40n) & 0xffn);
	bytes[1] = Number((timestamp >> 32n) & 0xffn);
	bytes[2] = Number((timestamp >> 24n) & 0xffn);
	bytes[3] = Number((timestamp >> 16n) & 0xffn);
	bytes[4] = Number((timestamp >> 8n) & 0xffn);
	bytes[5] = Number(timestamp & 0xffn);
	bytes[6] = (bytes[6] & 0x0f) | 0x70;
	bytes[8] = (bytes[8] & 0x3f) | 0x80;
	const hex = bytes.toString("hex");
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function isId(value: unknown): value is string {
	return typeof value === "string" && UUID_V7_PATTERN.test(value);
}

/** Milliseconds encoded in a UUIDv7, or `undefined` when the value is not a UUIDv7. */
export function idTimestamp(value: string): number | undefined {
	if (!isId(value)) {
		return undefined;
	}
	const hex = value.replace(/-/g, "").slice(0, 12);
	return Number(BigInt(`0x${hex}`));
}

/** ISO-8601 UTC timestamp — the only timestamp format persisted by the platform. */
export function nowIso(now: number = Date.now()): string {
	return new Date(now).toISOString();
}
