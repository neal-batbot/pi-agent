import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { SqliteDriver } from "./sqlite-driver.js";
import { DatabaseError } from "./types.js";

export interface MigrationFile {
	readonly name: string;
	readonly sql: string;
	readonly checksum: string;
}

export interface MigrationResult {
	readonly applied: readonly string[];
	readonly alreadyApplied: readonly string[];
}

const MIGRATIONS_TABLE = `
CREATE TABLE IF NOT EXISTS schema_migrations (
	name        TEXT PRIMARY KEY,
	checksum    TEXT NOT NULL,
	applied_at  TEXT NOT NULL
)`;

export function defaultMigrationsDir(): string {
	return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "migrations");
}

export async function loadMigrations(directory: string = defaultMigrationsDir()): Promise<MigrationFile[]> {
	const entries = (await readdir(directory)).filter((name) => name.endsWith(".sql")).sort();
	return Promise.all(
		entries.map(async (name) => {
			const sql = await readFile(path.join(directory, name), "utf8");
			return { name, sql, checksum: createHash("sha256").update(sql).digest("hex") };
		}),
	);
}

/**
 * Applies pending migrations.
 *
 * Idempotent by name, and hostile to drift: if a file's checksum differs from the
 * one recorded when it was applied, migration fails loudly rather than leaving the
 * schema and the repository quietly disagreeing.
 */
export async function migrate(
	database: SqliteDriver,
	directory: string = defaultMigrationsDir(),
): Promise<MigrationResult> {
	await database.exec(MIGRATIONS_TABLE);

	const migrations = await loadMigrations(directory);
	const recorded = new Map(
		(await database.query<{ name: string; checksum: string }>("SELECT name, checksum FROM schema_migrations")).map(
			(row) => [row.name, row.checksum],
		),
	);

	const applied: string[] = [];
	const alreadyApplied: string[] = [];

	for (const migration of migrations) {
		const existing = recorded.get(migration.name);
		if (existing !== undefined) {
			if (existing !== migration.checksum) {
				throw new DatabaseError(
					`Migration ${migration.name} changed after it was applied (recorded ${existing.slice(0, 12)}, found ${migration.checksum.slice(0, 12)}). ` +
						"Add a new migration instead of editing an applied one.",
					migration.name,
				);
			}
			alreadyApplied.push(migration.name);
			continue;
		}

		await database.transaction(async (tx) => {
			await database.exec(migration.sql);
			await tx.execute("INSERT INTO schema_migrations (name, checksum, applied_at) VALUES ($1, $2, $3)", [
				migration.name,
				migration.checksum,
				new Date().toISOString(),
			]);
		});
		applied.push(migration.name);
	}

	return { applied, alreadyApplied };
}
