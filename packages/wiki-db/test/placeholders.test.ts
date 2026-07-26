import { describe, expect, it } from "vitest";
import { highestPlaceholder, toSqliteSql } from "../src/placeholders.js";

describe("toSqliteSql", () => {
	it("rewrites numbered placeholders", () => {
		expect(toSqliteSql("SELECT * FROM t WHERE a = $1 AND b = $2")).toBe("SELECT * FROM t WHERE a = :p1 AND b = :p2");
	});

	it("preserves a parameter reused in several positions", () => {
		expect(toSqliteSql("SELECT $1, $1, $2")).toBe("SELECT :p1, :p1, :p2");
	});

	it("handles two-digit parameters", () => {
		expect(toSqliteSql("VALUES ($9, $10, $11)")).toBe("VALUES (:p9, :p10, :p11)");
	});

	it("leaves a dollar inside a single-quoted literal alone", () => {
		expect(toSqliteSql("SELECT '$1' , $1")).toBe("SELECT '$1' , :p1");
	});

	it("leaves a dollar inside a double-quoted identifier alone", () => {
		expect(toSqliteSql('SELECT "$1", $2')).toBe('SELECT "$1", :p2');
	});

	it("handles an escaped quote inside a literal", () => {
		expect(toSqliteSql("SELECT 'it''s $1', $1")).toBe("SELECT 'it''s $1', :p1");
	});

	it("leaves a dollar inside a line comment alone", () => {
		expect(toSqliteSql("-- $1 is not a parameter\nSELECT $1")).toBe("-- $1 is not a parameter\nSELECT :p1");
	});

	it("leaves a bare dollar alone", () => {
		expect(toSqliteSql("SELECT '100$' || $1")).toBe("SELECT '100$' || :p1");
	});

	it("is idempotent for SQL that has no parameters", () => {
		const sql = "CREATE TABLE t (id TEXT PRIMARY KEY)";
		expect(toSqliteSql(sql)).toBe(sql);
	});

	it("survives an unterminated literal without hanging", () => {
		expect(toSqliteSql("SELECT 'unterminated")).toBe("SELECT 'unterminated");
	});
});

describe("highestPlaceholder", () => {
	it("returns zero when there are no parameters", () => {
		expect(highestPlaceholder("SELECT 1")).toBe(0);
	});

	it("returns the largest index, not the count", () => {
		expect(highestPlaceholder("SELECT $1, $1, $3")).toBe(3);
	});

	it("ignores parameters inside literals", () => {
		expect(highestPlaceholder("SELECT '$9', $1")).toBe(1);
	});
});
