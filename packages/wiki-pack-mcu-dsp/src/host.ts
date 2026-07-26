import type { EvidenceCitation, MaintenanceSignalKind, TargetContext } from "@wiki-platform/contracts";
import type { WikiPage, WikiPageFrontmatter, WikiRevisionRef, WikiSearchHit } from "@wiki-platform/pages";
import type { RetrievalClient } from "@wiki-platform/retrieval-client";

export interface WikiReader {
	search(query: string, limit?: number): WikiSearchHit[];
	readPage(pageId: string, revision?: string): Promise<WikiPage>;
	/**
	 * Writes a page and makes it searchable immediately.
	 *
	 * `frontmatter` excludes `pageId` (supplied separately, as `readPage` does).
	 * The caller fills `corpusRevision`/`updatedAt` from the host's pinned
	 * revision and clock before calling this — the same rule `buildCitation`
	 * follows for citations, and for the same reason: those fields state a fact
	 * about the platform, not a claim the model gets to compose.
	 */
	writePage(
		pageId: string,
		frontmatter: Omit<WikiPageFrontmatter, "pageId">,
		body: string,
		commitMessage: string,
	): Promise<WikiRevisionRef>;
}

export interface SignalDraft {
	readonly kind: MaintenanceSignalKind;
	readonly topic: string;
	readonly missingEvidence: readonly string[];
	readonly targetContext?: TargetContext;
}

/**
 * Everything the pack needs from the platform, and nothing more.
 *
 * The pack is a Pi Package: it must not reach for a database handle, an HTTP
 * server or a filesystem. Narrowing its world to this interface is what keeps the
 * domain logic testable without any I/O, and what lets the same pack run inside
 * the interactive worker and the Maintainer worker unchanged.
 */
export interface PackHost {
	readonly knowledgeSpaceId: string;
	readonly retrieval: RetrievalClient;
	readonly wiki: WikiReader;

	/** The confirmed Target Context, or undefined until the user confirms one. */
	getTarget(): TargetContext | undefined;
	/** Records a target the Agent resolved, so later tools can rely on it. */
	setTarget(target: TargetContext): void;

	/** Publishes a citation to the run's evidence log and to the browser. */
	recordCitation(citation: EvidenceCitation): void;
	/** Records an anonymized knowledge gap. Never carries user prose. */
	recordSignal(draft: SignalDraft): void;

	readonly corpusRevision: string;
	/** Stable id factory, injected so tests are deterministic. */
	newId(): string;
	now(): string;
}

/**
 * Thrown by a tool when it cannot proceed without the user confirming a target.
 * Surfaced to the model as a `TARGET_UNRESOLVED` tool error rather than an
 * exception, because the model can act on it: it should ask.
 */
export class TargetRequiredError extends Error {
	constructor() {
		super("No Target Context has been confirmed for this session yet. Call resolve_target first.");
		this.name = "TargetRequiredError";
	}
}

export function requireTarget(host: PackHost): TargetContext {
	const target = host.getTarget();
	if (!target) {
		throw new TargetRequiredError();
	}
	return target;
}

/** Thrown by `write_wiki_page` when the page fails the Domain Pack's template checks. */
export class WikiTemplateValidationError extends Error {
	constructor(problems: { code: string; message: string }[]) {
		super(problems.map((problem) => `${problem.code}: ${problem.message}`).join("; "));
		this.name = "WikiTemplateValidationError";
	}
}
