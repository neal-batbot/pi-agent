import { defineTool } from "@earendil-works/pi-coding-agent";
import { checkAgainstTemplate } from "@wiki-platform/pages";
import { Type } from "typebox";
import { type PackHost, WikiTemplateValidationError } from "../host.js";
import { wikiTemplateRules } from "../wiki-seed.js";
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

const writeParameters = Type.Object({
	pageId: Type.String({
		description:
			"Page id, e.g. peripheral/adc or model/ns800rt1025. Lowercase letters, digits, hyphens and single-level slashes only.",
	}),
	title: Type.String({ minLength: 1, maxLength: 200 }),
	template: Type.String({
		description: "One of the Domain Pack's Wiki page templates, e.g. concept, model, peripheral, open-questions",
	}),
	body: Type.String({ minLength: 1, description: "Markdown body. Must include every section the template requires." }),
	sources: Type.Array(Type.String({ minLength: 1 }), {
		minItems: 1,
		description: "Raw Source relative paths this page's claims were compiled from",
	}),
	target: Type.Optional(
		Type.String({ description: "Target this page is about; required by target-specific templates like model" }),
	),
	reviewScopes: Type.Optional(Type.Array(Type.String())),
});

/**
 * Writes one Published Wiki page and commits it to `main`.
 *
 * The page id, template and required sections are checked against the Domain
 * Pack's manifest before anything touches disk, so a page that fails validation
 * comes back to the model as a fixable error rather than a bad commit.
 * `corpusRevision` and `updatedAt` are filled from the host, never the model:
 * a page always declares the truth about when and against what revision it was
 * written, not whatever the model claims.
 *
 * There is deliberately no review gate here. The Wiki is Git, every write is a
 * commit, and a wrong page is a `git revert` — cheaper than blocking every
 * write on a human, which is what kept the Wiki at fourteen seed pages.
 */
export function createWriteWikiPageTool(host: PackHost) {
	return defineTool({
		name: "write_wiki_page",
		label: "Write Wiki page",
		description:
			"Create or update a Published Wiki page once you have a well-evidenced, stable answer. This page becomes " +
			"the starting point every future question sees, so only write when the evidence is solid. If it contradicts " +
			"an existing page, write the conflict into the open-questions page instead of overwriting it.",
		promptSnippet: "write_wiki_page — commit a well-evidenced answer so the next question benefits from it",
		parameters: writeParameters,
		async execute(toolCallId, params) {
			return runTool(host, "write_wiki_page", toolCallId, async () => {
				const frontmatter = {
					title: params.title,
					template: params.template,
					// Omitted entirely when absent, not set to `undefined`: a template
					// that requires `target` checks key presence with `Object.keys`,
					// which would otherwise see the key regardless of its value.
					...(params.target ? { target: params.target } : {}),
					corpusRevision: host.corpusRevision,
					reviewScopes: params.reviewScopes ?? [],
					sources: params.sources,
					updatedAt: host.now(),
					extra: {},
				};
				const problems = checkAgainstTemplate(
					{ frontmatter: { ...frontmatter, pageId: params.pageId }, body: params.body },
					wikiTemplateRules(),
				);
				if (problems.length > 0) {
					throw new WikiTemplateValidationError(problems);
				}
				const revision = await host.wiki.writePage(
					params.pageId,
					frontmatter,
					params.body,
					`wiki: ${params.pageId}`,
				);
				return {
					data: { pageId: params.pageId, revision },
					summary: `Wrote Wiki page "${params.pageId}" at commit ${revision.commit.slice(0, 12)}.`,
				};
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
