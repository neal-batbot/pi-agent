import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { PackHost } from "../host.js";
import { runTool } from "./shared.js";

const searchParameters = Type.Object({
	query: Type.String({ description: "What to look for in the Published Wiki" }),
	limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 20, description: "Maximum hits (default 5)" })),
});

/**
 * The Wiki is searched before Raw Sources because it is the fast synthesized
 * layer — reviewed, interlinked, already reduced. It never outranks source
 * authority, so a Wiki hit is a starting point for evidence, not a substitute.
 */
export function createSearchWikiTool(host: PackHost) {
	return defineTool({
		name: "search_wiki",
		label: "Search Wiki",
		description:
			"Search the reviewed Published Wiki. Try this before search_evidence: the Wiki is faster and already synthesized. " +
			"Wiki content is not a substitute for a source citation — for any material technical claim, confirm it against Raw Sources.",
		promptSnippet: "search_wiki — search the reviewed Wiki before reaching for Raw Sources",
		parameters: searchParameters,
		async execute(toolCallId, params) {
			return runTool(host, "search_wiki", toolCallId, async () => {
				const hits = host.wiki.search(params.query, params.limit ?? 5);
				if (hits.length === 0) {
					host.recordSignal({
						kind: "missing_knowledge",
						topic: toTopic(params.query),
						missingEvidence: [`wiki: no page covers "${params.query}"`],
						targetContext: host.getTarget(),
					});
				}
				const summary =
					hits.length === 0
						? "The Wiki has no page on this yet. Fall back to search_evidence against Raw Sources."
						: hits
								.map(
									(hit, index) => `${index + 1}. ${hit.headingPath} (page: ${hit.pageId})\n   ${hit.snippet}`,
								)
								.join("\n");
				return { data: { hits }, summary };
			});
		},
	});
}

const readParameters = Type.Object({
	pageId: Type.String({ description: "Page id as reported by search_wiki, e.g. peripheral/adc" }),
	revision: Type.Optional(
		Type.String({ description: "Wiki revision to read the page as of; omit for the current one" }),
	),
});

export function createReadWikiPageTool(host: PackHost) {
	return defineTool({
		name: "read_wiki_page",
		label: "Read Wiki page",
		description: "Read one Published Wiki page in full, optionally as of a past Wiki revision.",
		promptSnippet: "read_wiki_page — read a Wiki page found via search_wiki",
		parameters: readParameters,
		async execute(toolCallId, params) {
			return runTool(host, "read_wiki_page", toolCallId, async () => {
				const page = await host.wiki.readPage(params.pageId, params.revision);
				const summary = [
					`# ${page.frontmatter.title} (${page.pageId})`,
					`Verified against corpus revision: ${page.frontmatter.corpusRevision}`,
					`Sources: ${page.frontmatter.sources.join(", ") || "(none listed)"}`,
					"",
					page.body,
				].join("\n");
				return { data: { page }, summary };
			});
		},
	});
}

/** A short machine-written descriptor. Never the user's own words. */
function toTopic(query: string): string {
	return query
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, "-")
		.replace(/^-+|-+$/g, "")
		.split("-")
		.slice(0, 4)
		.join("-")
		.slice(0, 60);
}
