import { describe, expect, it } from "vitest";
import { SqliteDriver } from "../src/sqlite-driver.js";
import { DatabaseError } from "../src/types.js";

async function seeded(): Promise<SqliteDriver> {
	const database = new SqliteDriver({ location: ":memory:" });
	await database.exec("CREATE TABLE t (id TEXT PRIMARY KEY, value TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0)");
	return database;
}

describe("SqliteDriver", () => {
	it("round-trips a row through PostgreSQL-dialect SQL", async () => {
		const database = await seeded();
		await database.execute("INSERT INTO t (id, value, n) VALUES ($1, $2, $3)", ["a", "hello", 7]);
		const row = await database.queryOne<{ id: string; value: string; n: number }>("SELECT * FROM t WHERE id = $1", [
			"a",
		]);
		expect(row).toEqual({ id: "a", value: "hello", n: 7 });
		await database.close();
	});

	it("supports one parameter used in several positions", async () => {
		const database = await seeded();
		await database.execute("INSERT INTO t (id, value) VALUES ($1, $1)", ["same"]);
		const row = await database.queryOne<{ value: string }>("SELECT value FROM t WHERE id = $1", ["same"]);
		expect(row?.value).toBe("same");
		await database.close();
	});

	it("reports how many rows an update touched", async () => {
		const database = await seeded();
		await database.execute("INSERT INTO t (id, value) VALUES ($1, $2)", ["a", "x"]);
		await database.execute("INSERT INTO t (id, value) VALUES ($1, $2)", ["b", "x"]);
		expect(await database.execute("UPDATE t SET value = $1 WHERE value = $2", ["y", "x"])).toBe(2);
		await database.close();
	});

	it("returns undefined rather than throwing when nothing matches", async () => {
		const database = await seeded();
		expect(await database.queryOne("SELECT * FROM t WHERE id = $1", ["missing"])).toBeUndefined();
		await database.close();
	});

	it("refuses a query with fewer parameters than it references", async () => {
		const database = await seeded();
		await expect(database.query("SELECT * FROM t WHERE id = $1 AND value = $2", ["a"])).rejects.toBeInstanceOf(
			DatabaseError,
		);
		await database.close();
	});

	it("wraps a SQL error with the offending statement", async () => {
		const database = await seeded();
		await expect(database.query("SELECT * FROM missing_table")).rejects.toMatchObject({
			name: "DatabaseError",
			sql: "SELECT * FROM missing_table",
		});
		await database.close();
	});

	it("enforces foreign keys", async () => {
		const database = new SqliteDriver({ location: ":memory:" });
		await database.exec("CREATE TABLE parent (id TEXT PRIMARY KEY)");
		await database.exec("CREATE TABLE child (id TEXT PRIMARY KEY, parent_id TEXT NOT NULL REFERENCES parent (id))");
		await expect(
			database.execute("INSERT INTO child (id, parent_id) VALUES ($1, $2)", ["c", "nope"]),
		).rejects.toBeInstanceOf(DatabaseError);
		await database.close();
	});
});

describe("transactions", () => {
	it("commits on success", async () => {
		const database = await seeded();
		await database.transaction(async (tx) => {
			await tx.execute("INSERT INTO t (id, value) VALUES ($1, $2)", ["a", "x"]);
		});
		expect(await database.queryOne("SELECT * FROM t WHERE id = $1", ["a"])).toBeDefined();
		await database.close();
	});

	it("rolls back everything when the operation throws", async () => {
		const database = await seeded();
		await expect(
			database.transaction(async (tx) => {
				await tx.execute("INSERT INTO t (id, value) VALUES ($1, $2)", ["a", "x"]);
				throw new Error("boom");
			}),
		).rejects.toThrow("boom");
		expect(await database.query("SELECT * FROM t")).toEqual([]);
		await database.close();
	});

	it("lets a nested call join the outer transaction rather than deadlocking", async () => {
		const database = await seeded();
		await database.transaction(async (outer) => {
			await outer.execute("INSERT INTO t (id, value) VALUES ($1, $2)", ["a", "x"]);
			await outer.transaction(async (inner) => {
				await inner.execute("INSERT INTO t (id, value) VALUES ($1, $2)", ["b", "y"]);
			});
		});
		expect(await database.query("SELECT * FROM t")).toHaveLength(2);
		await database.close();
	});

	it("aborts the whole unit of work when a nested call fails", async () => {
		const database = await seeded();
		await expect(
			database.transaction(async (outer) => {
				await outer.execute("INSERT INTO t (id, value) VALUES ($1, $2)", ["a", "x"]);
				await outer.transaction(async () => {
					throw new Error("inner failure");
				});
			}),
		).rejects.toThrow("inner failure");
		expect(await database.query("SELECT * FROM t")).toEqual([]);
		await database.close();
	});

	it("can start a fresh transaction after one rolled back", async () => {
		const database = await seeded();
		await expect(
			database.transaction(async () => {
				throw new Error("boom");
			}),
		).rejects.toThrow();
		await database.transaction(async (tx) => {
			await tx.execute("INSERT INTO t (id, value) VALUES ($1, $2)", ["a", "x"]);
		});
		expect(await database.query("SELECT * FROM t")).toHaveLength(1);
		await database.close();
	});
});
