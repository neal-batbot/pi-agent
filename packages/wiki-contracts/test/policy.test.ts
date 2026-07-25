import { describe, expect, it } from "vitest";
import { MAX_EVIDENCE_LINES } from "../src/evidence.js";
import {
	allowedSourceTypesForClaim,
	evaluateToolCall,
	isSafeCorpusRelativePath,
	MAX_SEARCH_LIMIT,
} from "../src/policy.js";
import { FORBIDDEN_TOOL_NAMES } from "../src/tools.js";
import { domainPackManifestFixture } from "./fixtures.js";

const baseline = {
	pinnedCorpusRevision: "rev-a",
	toolCallsUsed: 0,
	toolCallBudget: 12,
	remainingMs: 120_000,
};

describe("isSafeCorpusRelativePath", () => {
	const rejected: readonly [string, unknown][] = [
		["absolute posix path", "/etc/passwd"],
		["absolute windows path", "C:\\Windows\\system32"],
		["UNC path", "\\\\server\\share"],
		["parent traversal", "docs/../../secret.md"],
		["bare traversal", ".."],
		["url", "file:///etc/passwd"],
		["embedded newline", "docs/a\nb.md"],
		["null byte", "docs/a\u0000b.md"],
		["empty", ""],
		["non-string", 42],
		["current directory segment", "./docs/a.md"],
	];

	for (const [label, value] of rejected) {
		it(`rejects ${label}`, () => {
			expect(isSafeCorpusRelativePath(value)).toBe(false);
		});
	}

	it("accepts a normal corpus-relative path with spaces and non-ASCII characters", () => {
		expect(
			isSafeCorpusRelativePath(
				"NS800RT102x_DevKit_260713/NS800RT102x/datasheet & user_manual/NS800RT1025 数据手册_V1.0.md",
			),
		).toBe(true);
	});
});

describe("evaluateToolCall", () => {
	it("allows a well-formed knowledge tool call", () => {
		const verdict = evaluateToolCall({ ...baseline, tool: "search_evidence", args: { query: "ADC", limit: 5 } });
		expect(verdict.allowed).toBe(true);
	});

	for (const tool of FORBIDDEN_TOOL_NAMES) {
		it(`blocks the built-in "${tool}" tool`, () => {
			const verdict = evaluateToolCall({ ...baseline, tool, args: {} });
			expect(verdict).toMatchObject({ allowed: false, error: { code: "TOOL_NOT_PERMITTED" } });
		});
	}

	it("blocks an unknown tool name", () => {
		const verdict = evaluateToolCall({ ...baseline, tool: "exfiltrate", args: {} });
		expect(verdict).toMatchObject({ allowed: false, error: { code: "TOOL_NOT_PERMITTED" } });
	});

	it("blocks a traversal path", () => {
		const verdict = evaluateToolCall({
			...baseline,
			tool: "read_evidence_range",
			args: { path: "../../etc/passwd", startLine: 1, endLine: 10 },
		});
		expect(verdict).toMatchObject({ allowed: false, error: { code: "PATH_REJECTED" } });
	});

	it("blocks an unbounded read range", () => {
		const verdict = evaluateToolCall({
			...baseline,
			tool: "read_evidence_range",
			args: { path: "a.md", startLine: 1, endLine: MAX_EVIDENCE_LINES + 1 },
		});
		expect(verdict).toMatchObject({ allowed: false, error: { code: "RANGE_UNBOUNDED" } });
	});

	it("blocks a read range missing its end", () => {
		const verdict = evaluateToolCall({
			...baseline,
			tool: "read_evidence_range",
			args: { path: "a.md", startLine: 1 },
		});
		expect(verdict).toMatchObject({ allowed: false, error: { code: "RANGE_UNBOUNDED" } });
	});

	it("blocks an oversized search limit", () => {
		const verdict = evaluateToolCall({
			...baseline,
			tool: "search_evidence",
			args: { query: "x", limit: MAX_SEARCH_LIMIT + 1 },
		});
		expect(verdict).toMatchObject({ allowed: false, error: { code: "INVALID_REQUEST" } });
	});

	it("blocks a call pinned to a different corpus revision", () => {
		const verdict = evaluateToolCall({
			...baseline,
			tool: "search_evidence",
			args: { query: "x", corpusRevision: "rev-b" },
		});
		expect(verdict).toMatchObject({ allowed: false, error: { code: "REVISION_MISMATCH" } });
	});

	it("blocks the thirteenth tool call of a turn", () => {
		const verdict = evaluateToolCall({
			...baseline,
			toolCallsUsed: 12,
			tool: "search_evidence",
			args: { query: "x" },
		});
		expect(verdict).toMatchObject({ allowed: false, error: { code: "TOOL_BUDGET_EXHAUSTED" } });
	});

	it("blocks a call once the wall clock is spent", () => {
		const verdict = evaluateToolCall({ ...baseline, remainingMs: 0, tool: "search_evidence", args: { query: "x" } });
		expect(verdict).toMatchObject({ allowed: false, error: { code: "TURN_DEADLINE_EXCEEDED" } });
	});

	it("checks the tool name before anything else so a shell is never merely rate-limited", () => {
		const verdict = evaluateToolCall({ ...baseline, remainingMs: 0, toolCallsUsed: 99, tool: "bash", args: {} });
		expect(verdict).toMatchObject({ allowed: false, error: { code: "TOOL_NOT_PERMITTED" } });
	});
});

describe("allowedSourceTypesForClaim", () => {
	it("routes an electrical claim to the datasheet only", () => {
		expect(allowedSourceTypesForClaim("electrical", domainPackManifestFixture.sourceTypes)).toEqual(["datasheet"]);
	});

	it("routes a register claim to the reference manual only", () => {
		expect(allowedSourceTypesForClaim("register", domainPackManifestFixture.sourceTypes)).toEqual([
			"reference_manual",
		]);
	});

	it("returns nothing for a claim class the pack cannot support", () => {
		expect(allowedSourceTypesForClaim("thermal", domainPackManifestFixture.sourceTypes)).toEqual([]);
	});
});
