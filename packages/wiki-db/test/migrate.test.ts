import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defaultMigrationsDir, loadMigrations, migrate } from "../src/migrate.js";
import { SqliteDriver } from "../src/sqlite-driver.js";
import { DatabaseError } from "../src/types.js";

let scratch: string;

beforeEach(async () => {
	scratch = await mkdtemp(path.join(tmpdir(), "wiki-db-"));
});

afterEach(async () => {
	await rm(scratch, { recursive: true, force: true });
});

function memory(): SqliteDriver {
	return new SqliteDriver({ location: ":memory:" });
}

describe("the shipped schema", () => {
	it("applies cleanly and records itself", async () => {
		const database = memory();
		const result = await migrate(database);
		expect(result.applied).toEqual(["0001_init.sql"]);
		const tables = await database.query<{ name: string }>(
			"SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
		);
		const names = tables.map((row) => row.name);
		for (const expected of [
			"sessions",
			"messages",
			"runs",
			"run_events",
			"evidence_citations",
			"maintenance_signals",
			"wiki_proposals",
			"support_grants",
		]) {
			expect(names).toContain(expected);
		}
		await database.close();
	});

	it("is idempotent", async () => {
		const database = memory();
		await migrate(database);
		const second = await migrate(database);
		expect(second.applied).toEqual([]);
		expect(second.alreadyApplied).toEqual(["0001_init.sql"]);
		await database.close();
	});

	it("stays free of dialect-specific syntax so PostgreSQL can run it unchanged", async () => {
		const sql = await readFile(path.join(defaultMigrationsDir(), "0001_init.sql"), "utf8");
		// Comments name the forbidden constructs on purpose; check the statements.
		const statements = sql
			.split("\n")
			.filter((line) => !line.trimStart().startsWith("--"))
			.join("\n")
			.toUpperCase();
		for (const forbidden of [
			"AUTOINCREMENT",
			"WITHOUT ROWID",
			"SERIAL",
			"PRAGMA",
			"ON CONFLICT",
			"RETURNING",
			"STRICT",
		]) {
			expect(statements).not.toContain(forbidden);
		}
	});

	it("keeps maintenance signals free of any link back to a user or session", async () => {
		const sql = await readFile(path.join(defaultMigrationsDir(), "0001_init.sql"), "utf8");
		const table = sql.slice(
			sql.indexOf("CREATE TABLE maintenance_signals"),
			sql.indexOf("CREATE INDEX maintenance_signals_status_idx"),
		);
		expect(table).not.toContain("user_id");
		expect(table).not.toContain("session_id");
	});
});

describe("drift detection", () => {
	it("refuses to run when an applied migration was edited", async () => {
		await writeFile(path.join(scratch, "0001_a.sql"), "CREATE TABLE a (id TEXT PRIMARY KEY);");
		const database = memory();
		await migrate(database, scratch);

		await writeFile(path.join(scratch, "0001_a.sql"), "CREATE TABLE a (id TEXT PRIMARY KEY, extra TEXT);");
		await expect(migrate(database, scratch)).rejects.toBeInstanceOf(DatabaseError);
		await database.close();
	});

	it("applies a newly added migration without touching the earlier one", async () => {
		await writeFile(path.join(scratch, "0001_a.sql"), "CREATE TABLE a (id TEXT PRIMARY KEY);");
		const database = memory();
		await migrate(database, scratch);

		await writeFile(path.join(scratch, "0002_b.sql"), "CREATE TABLE b (id TEXT PRIMARY KEY);");
		const second = await migrate(database, scratch);
		expect(second.applied).toEqual(["0002_b.sql"]);
		expect(second.alreadyApplied).toEqual(["0001_a.sql"]);
		await database.close();
	});

	it("loads migrations in lexical order", async () => {
		await writeFile(path.join(scratch, "0002_b.sql"), "SELECT 1;");
		await writeFile(path.join(scratch, "0001_a.sql"), "SELECT 1;");
		const loaded = await loadMigrations(scratch);
		expect(loaded.map((migration) => migration.name)).toEqual(["0001_a.sql", "0002_b.sql"]);
	});
});
