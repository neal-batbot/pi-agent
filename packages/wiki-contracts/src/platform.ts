import { type Static, type TLiteral, type TSchema, type TUnion, Type } from "typebox";
import { Compile } from "typebox/compile";

/**
 * The platform contract version. A Domain Pack declares which version it targets;
 * the control plane refuses to activate a pack whose `platformContractVersion`
 * does not match. Bump this whenever a contract in this package changes shape.
 */
export const PLATFORM_CONTRACT_VERSION = "1.0.0";

/** Schema version stamped onto every persisted contract payload. */
export const CONTRACT_SCHEMA_VERSION = 1;

export interface ValidationIssue {
	readonly path: string;
	readonly message: string;
}

export type ValidationResult<T> =
	| { readonly ok: true; readonly value: T }
	| { readonly ok: false; readonly issues: readonly ValidationIssue[] };

/**
 * Wraps a TypeBox schema into a reusable validator.
 *
 * TypeBox is used rather than a second schema library because Pi's `defineTool`
 * already requires TypeBox schemas for tool parameters. One schema dialect keeps
 * the tool surface and the persistence surface describable by the same objects.
 */
export function createValidator<S extends TSchema>(schema: S, label: string) {
	const compiled = Compile(schema);
	return {
		schema,
		label,
		check(value: unknown): value is Static<S> {
			return compiled.Check(value);
		},
		validate(value: unknown): ValidationResult<Static<S>> {
			if (compiled.Check(value)) {
				return { ok: true, value: value as Static<S> };
			}
			const issues = [...compiled.Errors(value)].map((error) => ({
				path: error.instancePath === "" ? "/" : error.instancePath,
				message: error.message,
			}));
			return {
				ok: false,
				issues: issues.length > 0 ? issues : [{ path: "/", message: `${label}: value does not match schema` }],
			};
		},
		parse(value: unknown): Static<S> {
			const result = this.validate(value);
			if (!result.ok) {
				const detail = result.issues.map((issue) => `${issue.path}: ${issue.message}`).join("; ");
				throw new ContractViolationError(`${label} is invalid — ${detail}`, result.issues);
			}
			return result.value;
		},
	};
}

/**
 * A union of string literals built from a runtime array.
 *
 * TypeBox's `StaticUnion` only distributes over a *tuple* of member schemas, so
 * `Type.Union(values.map(Type.Literal))` — an array, not a tuple — collapses the
 * inferred static type to `never`. Declaring the result as a one-member tuple whose
 * member is `TLiteral<T>` makes `Static<…>` resolve to the full literal union while
 * the runtime value keeps its real multi-member `anyOf`. That keeps the exported
 * `as const` arrays the single source of truth for both worlds.
 */
export function literalUnion<T extends string>(values: readonly T[]): TUnion<[TLiteral<T>]> {
	return Type.Union(values.map((value) => Type.Literal(value))) as unknown as TUnion<[TLiteral<T>]>;
}

export class ContractViolationError extends Error {
	readonly issues: readonly ValidationIssue[];

	constructor(message: string, issues: readonly ValidationIssue[]) {
		super(message);
		this.name = "ContractViolationError";
		this.issues = issues;
	}
}
