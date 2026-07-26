import type { EvidenceCitation, TargetContext } from "@wiki-platform/contracts";
import type { WikiPage, WikiPageFrontmatter, WikiRevisionRef, WikiSearchHit } from "@wiki-platform/pages";
import type { RetrievalClient } from "@wiki-platform/retrieval-client";
import type { PackHost, SignalDraft, WikiReader } from "../src/host.js";

export const CORPUS_REVISION = "sha256:test";

export interface RetrievalStub {
	resolve?: (request: { model: string }) => Promise<unknown>;
	facets?: (request: { model: string }) => Promise<unknown>;
	search?: (request: Record<string, unknown>) => Promise<unknown>;
	read?: (request: Record<string, unknown>) => Promise<unknown>;
	dependencyContext?: (request: Record<string, unknown>) => Promise<unknown>;
}

export interface WikiStub {
	search?: (query: string, limit?: number) => WikiSearchHit[];
	readPage?: (pageId: string, revision?: string) => Promise<WikiPage>;
	writePage?: (
		pageId: string,
		frontmatter: Omit<WikiPageFrontmatter, "pageId">,
		body: string,
		commitMessage: string,
	) => Promise<WikiRevisionRef>;
}

export interface WrittenPage {
	readonly pageId: string;
	readonly frontmatter: Omit<WikiPageFrontmatter, "pageId">;
	readonly body: string;
	readonly commitMessage: string;
}

export class FakeHost implements PackHost {
	readonly knowledgeSpaceId = "space-1";
	readonly corpusRevision = CORPUS_REVISION;
	readonly citations: EvidenceCitation[] = [];
	readonly signals: SignalDraft[] = [];
	/** Every call to `wiki.writePage`, in order — the default stub's write log. */
	readonly writtenPages: WrittenPage[] = [];
	readonly retrieval: RetrievalClient;
	readonly wiki: WikiReader;

	private target: TargetContext | undefined;
	private counter = 0;

	constructor(retrieval: RetrievalStub = {}, wiki: WikiStub = {}) {
		this.retrieval = {
			resolve: retrieval.resolve ?? notStubbed("resolve"),
			facets: retrieval.facets ?? notStubbed("facets"),
			search: retrieval.search ?? notStubbed("search"),
			read: retrieval.read ?? notStubbed("read"),
			dependencyContext: retrieval.dependencyContext ?? notStubbed("dependencyContext"),
		} as unknown as RetrievalClient;

		this.wiki = {
			search: wiki.search ?? (() => []),
			readPage: wiki.readPage ?? notStubbed("readPage"),
			writePage:
				wiki.writePage ??
				(async (pageId, frontmatter, body, commitMessage) => {
					this.writtenPages.push({ pageId, frontmatter, body, commitMessage });
					return { commit: `fake-commit-${this.writtenPages.length}`, committedAt: this.now() };
				}),
		};
	}

	getTarget(): TargetContext | undefined {
		return this.target;
	}

	setTarget(target: TargetContext): void {
		this.target = target;
	}

	recordCitation(citation: EvidenceCitation): void {
		this.citations.push(citation);
	}

	recordSignal(draft: SignalDraft): void {
		this.signals.push(draft);
	}

	newId(): string {
		this.counter += 1;
		return `id-${this.counter}`;
	}

	now(): string {
		return "2026-07-25T00:00:00.000Z";
	}
}

function notStubbed(name: string) {
	return () => Promise.reject(new Error(`${name} was called but not stubbed in this test`));
}

export function confirmedTarget(overrides: Partial<TargetContext> = {}): TargetContext {
	return {
		targetId: "NS800RT1025",
		label: "NS800RT1025 (NS800RT102x)",
		attributes: { family: "NS800RT102x", model: "NS800RT1025", sdkVersion: "V0.6.0_Beta" },
		sourceRevision: "V1.0",
		corpusRevision: CORPUS_REVISION,
		confirmed: true,
		...overrides,
	};
}

export const RESOLVE_FIXTURE = {
	input: "NS800RT1025",
	normalized: "NS800RT1025",
	match_kind: "base_model" as const,
	match: {
		full_model: "NS800RT1025-DQFCY2",
		base_model: "NS800RT1025",
		family: "NS800RT102x",
		package_code: "DQFCY2",
		package: "LQFP",
		pins: 80,
		grade: "industrial",
		evidence_path: "NS800RT102x_DevKit_260713/datasheet.md",
		evidence_line: 296,
	},
};

export const FACETS_FIXTURE = {
	model: "NS800RT1025",
	family: "NS800RT102x",
	match_kind: "base_model",
	revisions: ["V1.0"],
	sdk_versions: ["V0.6.0_Beta"],
	source_types: ["datasheet", "application_note"],
	peripherals: ["adc", "epwm"],
	models: ["NS800RT1025-DQFCY2", "NS800RT1025-DQFEY2"],
};
