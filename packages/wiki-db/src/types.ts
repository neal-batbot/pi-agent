export type SqlValue = string | number | null;

export type Row = Record<string, unknown>;

/**
 * The database seam.
 *
 * Every query is written in PostgreSQL dialect with `$1..$n` parameters. Phase 1
 * runs on SQLite behind `SqliteDriver`, which rewrites the placeholders; Phase 2
 * swaps in a PostgreSQL driver and no call site changes.
 */
export interface WikiDb {
	/** Rows for a SELECT. */
	query<T extends Row = Row>(sql: string, params?: readonly SqlValue[]): Promise<T[]>;
	/** First row, or `undefined`. */
	queryOne<T extends Row = Row>(sql: string, params?: readonly SqlValue[]): Promise<T | undefined>;
	/** INSERT/UPDATE/DELETE; returns rows affected. */
	execute(sql: string, params?: readonly SqlValue[]): Promise<number>;
	/** Runs `operation` inside a transaction, rolling back if it throws. */
	transaction<T>(operation: (tx: WikiDb) => Promise<T>): Promise<T>;
	close(): Promise<void>;
}

export class DatabaseError extends Error {
	readonly sql: string;

	constructor(message: string, sql: string, options?: { cause?: unknown }) {
		super(message, options);
		this.name = "DatabaseError";
		this.sql = sql;
	}
}
