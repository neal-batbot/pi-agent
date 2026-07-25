import { describe, expect, it } from "vitest";
import { checkAgainstTemplate, parseFrontmatter, serializeFrontmatter } from "../src/frontmatter.js";
import { WikiPageError } from "../src/types.js";

const page = `---
pageId: model/ns800rt1025
title: NS800RT1025
template: model
target: NS800RT1025
corpusRevision: sha256:abc
reviewScopes: [family-ns800rt, electrical]
sources: [a/b.md, c/d.md]
updatedAt: 2026-07-25T00:00:00.000Z
status: seed
---

## Overview

Body text.

## Sources

- a/b.md
`;

describe("parseFrontmatter", () => {
	it("reads the declared keys", () => {
		const { frontmatter } = parseFrontmatter(page);
		expect(frontmatter.pageId).toBe("model/ns800rt1025");
		expect(frontmatter.template).toBe("model");
		expect(frontmatter.target).toBe("NS800RT1025");
		expect(frontmatter.reviewScopes).toEqual(["family-ns800rt", "electrical"]);
		expect(frontmatter.sources).toEqual(["a/b.md", "c/d.md"]);
	});

	it("keeps pack-specific keys in extra rather than dropping them", () => {
		expect(parseFrontmatter(page).frontmatter.extra).toEqual({ status: "seed" });
	});

	it("returns the body without the frontmatter block", () => {
		expect(parseFrontmatter(page).body.startsWith("## Overview")).toBe(true);
	});

	it("normalizes CRLF line endings", () => {
		expect(parseFrontmatter(page.replace(/\n/g, "\r\n")).frontmatter.pageId).toBe("model/ns800rt1025");
	});

	it("rejects a page with no frontmatter", () => {
		expect(() => parseFrontmatter("# Just a heading")).toThrow(WikiPageError);
	});

	it("rejects an unterminated frontmatter block", () => {
		expect(() => parseFrontmatter("---\npageId: a\n")).toThrow(WikiPageError);
	});

	it("rejects frontmatter missing a required key", () => {
		expect(() => parseFrontmatter("---\npageId: a\n---\nbody")).toThrow(/title/);
	});

	it("treats an empty list as empty rather than as one blank entry", () => {
		const minimal = page.replace("reviewScopes: [family-ns800rt, electrical]", "reviewScopes: []");
		expect(parseFrontmatter(minimal).frontmatter.reviewScopes).toEqual([]);
	});
});

describe("serializeFrontmatter", () => {
	it("round-trips a page", () => {
		const parsed = parseFrontmatter(page);
		const reparsed = parseFrontmatter(serializeFrontmatter(parsed.frontmatter, parsed.body));
		expect(reparsed.frontmatter).toEqual(parsed.frontmatter);
		expect(reparsed.body.trim()).toBe(parsed.body.trim());
	});
});

describe("checkAgainstTemplate", () => {
	const templates = [
		{
			id: "model",
			requiredFrontmatter: ["pageId", "template", "target", "corpusRevision"],
			requiredSections: ["Overview", "Sources"],
		},
	];

	it("passes a conforming page", () => {
		expect(checkAgainstTemplate(parseFrontmatter(page), templates)).toEqual([]);
	});

	it("flags a missing required section", () => {
		const withoutSources = { ...parseFrontmatter(page), body: "## Overview\n\ntext" };
		expect(checkAgainstTemplate(withoutSources, templates)).toEqual([
			{ code: "MISSING_SECTION", message: 'Template "model" requires a "Sources" section' },
		]);
	});

	it("flags a template the pack does not declare", () => {
		const parsed = parseFrontmatter(page);
		const problems = checkAgainstTemplate(
			{ ...parsed, frontmatter: { ...parsed.frontmatter, template: "invented" } },
			templates,
		);
		expect(problems[0].code).toBe("UNKNOWN_TEMPLATE");
	});

	it("accepts a required key that a pack supplies through extra", () => {
		const parsed = parseFrontmatter(page);
		const problems = checkAgainstTemplate(parsed, [
			{ id: "model", requiredFrontmatter: ["status"], requiredSections: [] },
		]);
		expect(problems).toEqual([]);
	});
});
