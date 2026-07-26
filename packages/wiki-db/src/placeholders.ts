/**
 * Rewrites PostgreSQL `$n` placeholders into SQLite named parameters `:pN`.
 *
 * All platform SQL is written in PostgreSQL dialect so that Phase 2 is a driver
 * swap rather than a rewrite. Named parameters — rather than SQLite's `?n` — are
 * the target because `node:sqlite` binds `?`-style parameters positionally, which
 * silently breaks the PostgreSQL semantics of reusing one parameter in several
 * positions. Named parameters carry that reuse correctly.
 *
 * String literals, quoted identifiers and line comments are skipped, so a `$1`
 * inside quoted text is left untouched.
 */
export function toSqliteSql(sql: string): string {
	let out = "";
	let index = 0;

	while (index < sql.length) {
		const char = sql[index];

		if (char === "'" || char === '"') {
			const end = skipQuoted(sql, index, char);
			out += sql.slice(index, end);
			index = end;
			continue;
		}

		if (char === "-" && sql[index + 1] === "-") {
			const end = sql.indexOf("\n", index);
			const stop = end === -1 ? sql.length : end;
			out += sql.slice(index, stop);
			index = stop;
			continue;
		}

		if (char === "$") {
			const match = /^\$(\d+)/.exec(sql.slice(index));
			if (match) {
				out += `:${parameterName(Number.parseInt(match[1], 10))}`;
				index += match[0].length;
				continue;
			}
		}

		out += char;
		index += 1;
	}

	return out;
}

/** Name given to the nth PostgreSQL parameter in the rewritten SQL. */
export function parameterName(position: number): string {
	return `p${position}`;
}

function skipQuoted(sql: string, start: number, quote: string): number {
	let index = start + 1;
	while (index < sql.length) {
		if (sql[index] === quote) {
			// Doubled quote is an escaped quote, not a terminator.
			if (sql[index + 1] === quote) {
				index += 2;
				continue;
			}
			return index + 1;
		}
		index += 1;
	}
	return sql.length;
}

/** Highest `$n` referenced, used to check the caller supplied enough parameters. */
export function highestPlaceholder(sql: string): number {
	let highest = 0;
	for (const match of toSqliteSql(sql).matchAll(/:p(\d+)/g)) {
		highest = Math.max(highest, Number.parseInt(match[1], 10));
	}
	return highest;
}

/** Positional parameters as the named-parameter object `node:sqlite` expects. */
export function toNamedParameters(params: readonly (string | number | null)[]): Record<string, string | number | null> {
	const named: Record<string, string | number | null> = {};
	params.forEach((value, position) => {
		named[parameterName(position + 1)] = value;
	});
	return named;
}
