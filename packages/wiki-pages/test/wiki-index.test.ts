import { describe, expect, it } from "vitest";
import { parseFrontmatter } from "../src/frontmatter.js";
import type { WikiPage } from "../src/types.js";
import { splitSections, WikiIndex } from "../src/wiki-index.js";

function page(pageId: string, title: string, body: string): WikiPage {
	const content = `---
pageId: ${pageId}
title: ${title}
template: concept
corpusRevision: sha256:abc
reviewScopes: [sdk]
sources: [a.md]
updatedAt: 2026-07-25T00:00:00.000Z
---

${body}`;
	const parsed = parseFrontmatter(content);
	return { pageId, relativePath: `pages/${pageId}.md`, frontmatter: parsed.frontmatter, body: parsed.body };
}

const pages = [
	page(
		"concept/w1c",
		"W1C registers",
		"## Meaning\n\nWrite 1 to Clear means writing a one clears the flag.\n\n## Caveats\n\nReading does not clear it.",
	),
	page(
		"peripheral/adc",
		"ADC",
		"## Overview\n\nThe ADC converts analog inputs.\n\n## Trigger sources\n\nePWM can trigger a conversion.",
	),
];

function indexed(): WikiIndex {
	const index = new WikiIndex();
	index.replace(pages, "commit-1");
	return index;
}

describe("splitSections", () => {
	it("splits on headings and keeps the heading trail", () => {
		const sections = splitSections(pages[0]);
		expect(sections.map((section) => section.headingPath)).toEqual([
			"W1C registers > Meaning",
			"W1C registers > Caveats",
		]);
	});

	it("falls back to one section for a page with no headings", () => {
		const sections = splitSections(page("a", "A", "Just prose."));
		expect(sections).toHaveLength(1);
		expect(sections[0].headingPath).toBe("A");
	});

	it("nests deeper headings under their parent", () => {
		const sections = splitSections(page("a", "A", "# Top\n\nx\n\n## Nested\n\ny"));
		expect(sections.map((section) => section.headingPath)).toEqual(["A > Top", "A > Top > Nested"]);
	});
});

describe("WikiIndex", () => {
	it("records the revision it was built from", () => {
		expect(indexed().revision).toBe("commit-1");
	});

	it("finds a page by a term in its body", () => {
		const hits = indexed().search("W1C");
		expect(hits[0].pageId).toBe("concept/w1c");
		expect(hits[0].headingPath).toContain("W1C registers");
	});

	it("points at the section that answers the question, not just the page", () => {
		const hits = indexed().search("ePWM");
		expect(hits[0].pageId).toBe("peripheral/adc");
		expect(hits[0].headingPath).toBe("ADC > Trigger sources");
	});

	it("returns nothing for an empty query rather than everything", () => {
		expect(indexed().search("   ")).toEqual([]);
	});

	it("returns nothing when there is no match", () => {
		expect(indexed().search("nonexistentterm")).toEqual([]);
	});

	it("caps the number of results", () => {
		expect(indexed().search("the", 1)).toHaveLength(1);
	});

	it("survives a natural-language question with punctuation", () => {
		expect(() => indexed().search('What does "W1C" mean? (and why)')).not.toThrow();
	});

	it("drops removed pages on rebuild", () => {
		const index = indexed();
		index.replace([pages[1]], "commit-2");
		expect(index.search("W1C")).toEqual([]);
		expect(index.revision).toBe("commit-2");
	});
});

describe("WikiIndex incremental updates", () => {
	function fakeStore(byId: Map<string, WikiPage>, commit: string) {
		return {
			readPage: async (pageId: string) => {
				const found = byId.get(pageId);
				if (!found) {
					throw new Error(`no such page: ${pageId}`);
				}
				return found;
			},
			currentRevision: async () => ({ commit, committedAt: "2026-07-26T00:00:00.000Z" }),
		};
	}

	it("re-indexes only the changed page and keeps the rest searchable", async () => {
		const index = indexed();
		const updated = page("peripheral/adc", "ADC", "## Overview\n\nNow with oversampling support.");
		const store = fakeStore(new Map([[updated.pageId, updated]]), "commit-2");

		await index.applyPageChanges(store, ["peripheral/adc"]);

		expect(index.search("oversampling")[0]?.pageId).toBe("peripheral/adc");
		expect(index.search("ePWM")).toEqual([]);
		expect(index.search("W1C")[0]?.pageId).toBe("concept/w1c");
		expect(index.revision).toBe("commit-2");
	});

	it("drops deleted pages from the index", async () => {
		const index = indexed();
		const store = fakeStore(new Map(), "commit-3");

		await index.applyPageChanges(store, [], ["concept/w1c"]);

		expect(index.search("W1C")).toEqual([]);
		expect(index.search("ADC")[0]?.pageId).toBe("peripheral/adc");
		expect(index.sectionCount).toBe(2);
	});

	it("indexes a brand-new page without touching existing sections", async () => {
		const index = indexed();
		const fresh = page("family/ns800rt", "NS800RT family", "## Overview\n\nReal-time control MCUs.");
		const store = fakeStore(new Map([[fresh.pageId, fresh]]), "commit-4");

		await index.applyPageChanges(store, ["family/ns800rt"]);

		expect(index.search("Real-time")[0]?.pageId).toBe("family/ns800rt");
		expect(index.search("W1C")[0]?.pageId).toBe("concept/w1c");
		expect(index.sectionCount).toBe(5);
	});
});
