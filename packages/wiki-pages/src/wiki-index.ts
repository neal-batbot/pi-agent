import type { GitWikiStore } from "./git-wiki-store.js";
import { tokenize } from "./tokenize.js";
import type { WikiPage, WikiSearchHit } from "./types.js";

const MAX_SNIPPET_CHARS = 400;
const MAX_RESULTS = 20;

// Okapi BM25 defaults; k1 controls term-frequency saturation, b length normalization.
const K1 = 1.2;
const B = 0.75;

export interface IndexedSection {
	readonly pageId: string;
	readonly title: string;
	readonly template: string;
	readonly headingPath: string;
	readonly content: string;
	readonly termFrequencies: ReadonlyMap<string, number>;
	readonly length: number;
}

/**
 * Full-text index over the Published Wiki.
 *
 * Implemented as a small in-memory BM25 rather than SQLite FTS5 for two reasons:
 * Node's bundled `node:sqlite` is compiled without FTS5, and FTS5's default
 * tokenizer treats a run of Chinese as a single token, which would make the
 * Chinese half of this corpus effectively unsearchable. A Wiki is thousands of
 * sections, not millions, so an in-memory index is the right size of solution.
 *
 * The index is derived and never authoritative: it is rebuilt whenever the Wiki
 * revision changes, so a stale index can never outvote the repository.
 */
export class WikiIndex {
	private sections: IndexedSection[] = [];
	private postings = new Map<string, number[]>();
	private averageLength = 0;
	private indexedRevision: string | undefined;

	get revision(): string | undefined {
		return this.indexedRevision;
	}

	get sectionCount(): number {
		return this.sections.length;
	}

	async rebuildFrom(store: GitWikiStore): Promise<{ revision: string; pages: number; sections: number }> {
		const { commit } = await store.currentRevision();
		const pages = await store.readAllPages();
		return { revision: commit, ...this.replace(pages, commit) };
	}

	replace(pages: readonly WikiPage[], revision: string): { pages: number; sections: number } {
		this.install(
			pages.flatMap((page) => indexSections(page)),
			revision,
		);
		return { pages: pages.length, sections: this.sections.length };
	}

	/**
	 * Applies one write-back's worth of page changes without re-reading the whole
	 * Wiki. Untouched pages keep their already-tokenized sections; only the changed
	 * pages hit git and the tokenizer. The postings map is recomputed from the
	 * section list, which is in-memory work and stays cheap at Wiki scale.
	 */
	async applyPageChanges(
		store: Pick<GitWikiStore, "readPage" | "currentRevision">,
		changedPageIds: readonly string[],
		deletedPageIds: readonly string[] = [],
	): Promise<{ sections: number }> {
		const affected = new Set([...changedPageIds, ...deletedPageIds]);
		const kept = this.sections.filter((section) => !affected.has(section.pageId));

		const rebuilt: IndexedSection[] = [...kept];
		for (const pageId of changedPageIds) {
			rebuilt.push(...indexSections(await store.readPage(pageId)));
		}

		const { commit } = await store.currentRevision();
		this.install(rebuilt, commit);
		return { sections: this.sections.length };
	}

	private install(sections: readonly IndexedSection[], revision: string): void {
		const postings = new Map<string, number[]>();
		sections.forEach((section, position) => {
			for (const term of section.termFrequencies.keys()) {
				const list = postings.get(term);
				if (list) {
					list.push(position);
				} else {
					postings.set(term, [position]);
				}
			}
		});

		this.sections = [...sections];
		this.postings = postings;
		this.averageLength =
			sections.length === 0 ? 0 : sections.reduce((total, section) => total + section.length, 0) / sections.length;
		this.indexedRevision = revision;
	}

	/**
	 * Searches the Wiki. The Agent tries this before Raw Sources: the Wiki is the
	 * fast synthesized layer, even though it never outranks source authority.
	 */
	search(query: string, limit = 5): WikiSearchHit[] {
		const terms = [...new Set(tokenize(query))];
		if (terms.length === 0 || this.sections.length === 0) {
			return [];
		}
		const capped = Math.max(1, Math.min(limit, MAX_RESULTS));
		const scores = new Map<number, number>();

		for (const term of terms) {
			const matches = this.postings.get(term);
			if (!matches) {
				continue;
			}
			const inverseDocumentFrequency = Math.log(
				1 + (this.sections.length - matches.length + 0.5) / (matches.length + 0.5),
			);
			for (const position of matches) {
				const section = this.sections[position];
				const frequency = section.termFrequencies.get(term) ?? 0;
				const normalization = K1 * (1 - B + (B * section.length) / (this.averageLength || 1));
				const contribution = inverseDocumentFrequency * ((frequency * (K1 + 1)) / (frequency + normalization));
				scores.set(position, (scores.get(position) ?? 0) + contribution);
			}
		}

		return [...scores.entries()]
			.sort((left, right) => right[1] - left[1] || left[0] - right[0])
			.slice(0, capped)
			.map(([position, score]) => {
				const section = this.sections[position];
				return {
					pageId: section.pageId,
					title: section.title,
					template: section.template,
					headingPath: section.headingPath,
					snippet: clip(section.content, query),
					score: Number(score.toFixed(4)),
				};
			});
	}
}

/** Tokenizes one page into its indexed sections. */
function indexSections(page: WikiPage): IndexedSection[] {
	return splitSections(page).map((section) => {
		const tokens = tokenize(`${page.frontmatter.title} ${section.headingPath} ${section.content}`);
		const termFrequencies = new Map<string, number>();
		for (const token of tokens) {
			termFrequencies.set(token, (termFrequencies.get(token) ?? 0) + 1);
		}
		return {
			pageId: page.pageId,
			title: page.frontmatter.title,
			template: page.frontmatter.template,
			headingPath: section.headingPath,
			content: section.content,
			termFrequencies,
			length: tokens.length,
		};
	});
}

interface Section {
	readonly headingPath: string;
	readonly content: string;
}

/** Splits a page body into heading-delimited sections, keeping the heading trail. */
export function splitSections(page: WikiPage): Section[] {
	const lines = page.body.split("\n");
	const sections: Section[] = [];
	const trail: string[] = [];
	let buffer: string[] = [];
	let currentPath = page.frontmatter.title;

	const flush = () => {
		const content = buffer.join("\n").trim();
		if (content.length > 0) {
			sections.push({ headingPath: currentPath, content });
		}
		buffer = [];
	};

	for (const line of lines) {
		const heading = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
		if (heading) {
			flush();
			const depth = heading[1].length;
			trail.length = Math.max(0, depth - 1);
			trail[depth - 1] = heading[2];
			currentPath = [page.frontmatter.title, ...trail.filter(Boolean)].join(" > ");
			continue;
		}
		buffer.push(line);
	}
	flush();

	return sections.length > 0 ? sections : [{ headingPath: page.frontmatter.title, content: page.body.trim() }];
}

function clip(content: string, query: string): string {
	const needle = query.split(/\s+/)[0]?.toLowerCase() ?? "";
	const at = needle ? content.toLowerCase().indexOf(needle) : -1;
	const start = at > 80 ? at - 80 : 0;
	const slice = content.slice(start, start + MAX_SNIPPET_CHARS);
	return (start > 0 ? "…" : "") + slice + (start + MAX_SNIPPET_CHARS < content.length ? "…" : "");
}
