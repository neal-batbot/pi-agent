/** Frontmatter every Published Wiki page carries. */
export interface WikiPageFrontmatter {
	readonly pageId: string;
	readonly title: string;
	readonly template: string;
	/** Target this page is about, when it is target-specific. */
	readonly target?: string;
	/** Corpus revision the page's claims were last verified against. */
	readonly corpusRevision: string;
	/** Review scopes that govern changes to this page. */
	readonly reviewScopes: readonly string[];
	/** Source paths this page's claims were compiled from. */
	readonly sources: readonly string[];
	readonly updatedAt: string;
	/** Extra keys a Domain Pack template declares. */
	readonly extra: Readonly<Record<string, string>>;
}

export interface WikiPage {
	readonly pageId: string;
	readonly relativePath: string;
	readonly frontmatter: WikiPageFrontmatter;
	readonly body: string;
}

export interface WikiSearchHit {
	readonly pageId: string;
	readonly title: string;
	readonly template: string;
	readonly headingPath: string;
	readonly snippet: string;
	readonly score: number;
}

export interface WikiRevisionRef {
	/** Git commit the Published Wiki is pinned to. */
	readonly commit: string;
	readonly committedAt: string;
}

export class WikiPageError extends Error {
	readonly code: "PAGE_NOT_FOUND" | "PAGE_INVALID" | "REPOSITORY_UNAVAILABLE" | "PATH_REJECTED";

	constructor(code: WikiPageError["code"], message: string, options?: { cause?: unknown }) {
		super(message, options);
		this.name = "WikiPageError";
		this.code = code;
	}
}
