import { DatabaseSync } from "node:sqlite";
import { highestPlaceholder, toNamedParameters, toSqliteSql } from "./placeholders.js";
import { DatabaseError, type Row, type SqlValue, type WikiDb } from "./types.js";

export interface SqliteDriverOptions {
	/** File path, or `:memory:` for tests. */
	readonly location: string;
}

/**
 * SQLite implementation of {@link WikiDb}, built on Node's bundled `node:sqlite`.
 *
 * Zero native dependencies is the point: Phase 1 has to run on a laptop and a
 * bare Ubuntu host without a build toolchain, and the store is temporary anyway.
 */
export class SqliteDriver implements WikiDb {
	private readonly database: DatabaseSync;
	private readonly owned: boolean;
	private depth = 0;

	constructor(options: SqliteDriverOptions | DatabaseSync) {
		if (options instanceof DatabaseSync) {
			this.database = options;
			this.owned = false;
		} else {
			this.database = new DatabaseSync(options.location);
			this.owned = true;
			// WAL keeps the single writer from blocking SSE replay reads.
			this.database.exec("PRAGMA journal_mode = WAL");
			this.database.exec("PRAGMA foreign_keys = ON");
			this.database.exec("PRAGMA busy_timeout = 5000");
		}
	}

	async query<T extends Row = Row>(sql: string, params: readonly SqlValue[] = []): Promise<T[]> {
		return this.run(sql, params, (statement, values) => statement.all(values) as T[]);
	}

	async queryOne<T extends Row = Row>(sql: string, params: readonly SqlValue[] = []): Promise<T | undefined> {
		const rows = await this.query<T>(sql, params);
		return rows[0];
	}

	async execute(sql: string, params: readonly SqlValue[] = []): Promise<number> {
		return this.run(sql, params, (statement, values) => Number(statement.run(values).changes));
	}

	/** Runs several statements with no parameters, e.g. a migration file. */
	async exec(sql: string): Promise<void> {
		try {
			this.database.exec(toSqliteSql(sql));
		} catch (error) {
			throw new DatabaseError(`Failed to execute script: ${describe(error)}`, sql, { cause: error });
		}
	}

	/**
	 * SQLite has no nested transactions, so a nested call joins the outer one.
	 * That matches PostgreSQL's default behaviour for the way this code uses it:
	 * an inner failure aborts the whole outer unit of work.
	 */
	async transaction<T>(operation: (tx: WikiDb) => Promise<T>): Promise<T> {
		if (this.depth > 0) {
			this.depth += 1;
			try {
				return await operation(this);
			} finally {
				this.depth -= 1;
			}
		}

		this.database.exec("BEGIN");
		this.depth = 1;
		try {
			const result = await operation(this);
			this.database.exec("COMMIT");
			return result;
		} catch (error) {
			try {
				this.database.exec("ROLLBACK");
			} catch {
				// A rollback failure must not mask the original error.
			}
			throw error;
		} finally {
			this.depth = 0;
		}
	}

	async close(): Promise<void> {
		if (this.owned) {
			this.database.close();
		}
	}

	private run<T>(
		sql: string,
		params: readonly SqlValue[],
		apply: (statement: ReturnType<DatabaseSync["prepare"]>, values: Record<string, SqlValue>) => T,
	): T {
		const translated = toSqliteSql(sql);
		const required = highestPlaceholder(sql);
		if (params.length < required) {
			throw new DatabaseError(
				`Query references $${required} but only ${params.length} parameters were supplied`,
				sql,
			);
		}
		try {
			const statement = this.database.prepare(translated);
			return apply(statement, toNamedParameters(params.slice(0, required)));
		} catch (error) {
			throw new DatabaseError(`Query failed: ${describe(error)}`, sql, { cause: error });
		}
	}
}

function describe(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
