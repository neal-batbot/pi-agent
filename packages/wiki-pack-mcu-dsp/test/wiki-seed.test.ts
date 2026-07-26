import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { checkAgainstTemplate, GitWikiStore, parseFrontmatter, WikiIndex } from "@wiki-platform/pages";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { packManifest } from "../src/source-authority.js";
import { readSeedPages, seedWikiRepository, wikiTemplateRules } from "../src/wiki-seed.js";

let scratch: string;

beforeEach(async () => {
	scratch = await mkdtemp(path.join(tmpdir(), "wiki-seed-"));
});

afterEach(async () => {
	await rm(scratch, { recursive: true, force: true });
});

const pages = readSeedPages().map((page) => ({ ...page, parsed: parseFrontmatter(page.content) }));

describe("the Wiki Seed", () => {
	it("is a seed, not a corpus conversion", () => {
		// Small on purpose: the design says the Wiki grows from questions, not from
		// bulk-converting 3.2 GB of sources.
		expect(pages.length).toBeGreaterThanOrEqual(12);
		expect(pages.length).toBeLessThan(40);
	});

	it("declares a template the pack actually knows about, on every page", () => {
		const known = new Set(packManifest.wikiPageTemplates.map((template) => template.id));
		for (const page of pages) {
			expect(known).toContain(page.parsed.frontmatter.template);
		}
	});

	it("satisfies its own template rules", () => {
		const rules = wikiTemplateRules();
		for (const page of pages) {
			expect({ page: page.relativePath, problems: checkAgainstTemplate(page.parsed, rules) }).toEqual({
				page: page.relativePath,
				problems: [],
			});
		}
	});

	it("puts every page's declared id where the store expects to find it", () => {
		for (const page of pages) {
			expect(`pages/${page.parsed.frontmatter.pageId}.md`).toBe(page.relativePath);
		}
	});

	it("cites a source on every page", () => {
		for (const page of pages) {
			expect({ page: page.relativePath, sources: page.parsed.frontmatter.sources.length }).toEqual({
				page: page.relativePath,
				sources: expect.any(Number),
			});
			expect(page.parsed.frontmatter.sources.length).toBeGreaterThan(0);
		}
	});

	it("pins every page to one corpus revision", () => {
		const revisions = new Set(pages.map((page) => page.parsed.frontmatter.corpusRevision));
		expect(revisions.size).toBe(1);
	});

	it("covers all seven device families in the corpus", () => {
		const familyPages = pages.filter((page) => page.parsed.frontmatter.template === "family");
		expect(familyPages).toHaveLength(7);
	});

	it("keeps electrical and register claims out of the seed", () => {
		// The seed only asserts ordering-code facts, which are the one category with
		// complete, unambiguous evidence. Anything else has to be earned by a
		// reviewed proposal.
		for (const page of pages.filter((candidate) => candidate.parsed.frontmatter.template === "family")) {
			expect(page.parsed.body).not.toMatch(/最大工作电压|absolute maximum rating|寄存器地址/);
		}
	});

	it("has no internal link pointing at a page that does not exist", () => {
		const ids = new Set(pages.map((page) => page.parsed.frontmatter.pageId));
		for (const page of pages) {
			for (const match of page.parsed.body.matchAll(/\[[^\]]+\]\(([^)\s]+)\)/g)) {
				const targetId = match[1];
				if (!targetId.startsWith("http")) {
					expect({ from: page.relativePath, to: targetId, exists: ids.has(targetId) }).toEqual({
						from: page.relativePath,
						to: targetId,
						exists: true,
					});
				}
			}
		}
	});
});

describe("seeding a repository", () => {
	it("creates a git repository with one commit", async () => {
		const result = seedWikiRepository(path.join(scratch, "wiki"));
		expect(result.created).toBe(true);
		expect(result.commit).toMatch(/^[0-9a-f]{40}$/);

		const store = new GitWikiStore({ repositoryPath: result.repositoryPath });
		expect((await store.listPageIds()).length).toBe(result.pages);
	});

	it("refuses to re-seed over existing publication history", async () => {
		const first = seedWikiRepository(path.join(scratch, "wiki"));
		const second = seedWikiRepository(path.join(scratch, "wiki"));
		expect(second.created).toBe(false);
		expect(second.commit).toBe(first.commit);
	});

	it("produces a Wiki the search tool can actually search", async () => {
		const result = seedWikiRepository(path.join(scratch, "wiki"));
		const store = new GitWikiStore({ repositoryPath: result.repositoryPath });
		const index = new WikiIndex();
		await index.rebuildFrom(store);

		expect(index.search("W1C")[0]?.pageId).toBe("glossary");
		expect(index.search("NS800RT1025")[0]?.pageId).toMatch(/family\/ns800rt102x|index/);
		expect(index.search("写1清零").length).toBeGreaterThan(0);
	});

	it("reads a seeded page back through the store at its commit", async () => {
		const result = seedWikiRepository(path.join(scratch, "wiki"));
		const store = new GitWikiStore({ repositoryPath: result.repositoryPath });
		const page = await store.readPage("glossary", result.commit);
		expect(page.frontmatter.title).toBe("术语表");
	});
});
