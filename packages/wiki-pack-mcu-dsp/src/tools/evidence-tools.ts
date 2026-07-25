import { defineTool } from "@earendil-works/pi-coding-agent";
import { MAX_EVIDENCE_LINES } from "@wiki-platform/contracts";
import { Type } from "typebox";
import { classifyClaim, preferredSourceTypes } from "../claim-classifier.js";
import { type PackHost, requireTarget } from "../host.js";
import { corpusFiltersFor, sourceTypesFor } from "../source-authority.js";
import { buildCitation, describeHits, hitExcerpt, hitLocator, runTool } from "./shared.js";

const searchParameters = Type.Object({
	query: Type.String({ description: "Register name, macro, API, or a phrase from the documentation" }),
	sourceTypes: Type.Optional(
		Type.Array(Type.String(), {
			maxItems: 4,
			description:
				"Restrict to these source types: datasheet, reference_manual, application_note, sdk. Omit to let the tool choose by claim type.",
		}),
	),
	topic: Type.Optional(Type.String({ description: "Peripheral or section hint, e.g. adc, epwm" })),
	limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 20, description: "Maximum hits (default 5)" })),
});

/**
 * Searches Raw Sources for evidence.
 *
 * When the caller does not name source types, the tool picks them from the claim
 * class rather than searching everything: a question about an absolute maximum
 * rating goes to the datasheet, and a question about a driver goes to the SDK.
 * That routing is what keeps an SDK example from being offered as the authority
 * on a hardware limit.
 */
export function createSearchEvidenceTool(host: PackHost) {
	return defineTool({
		name: "search_evidence",
		label: "Search evidence",
		description:
			"Search the immutable Raw Sources for evidence about the confirmed target. Returns bounded excerpts with exact paths and line ranges, " +
			"each recorded as a citation. Source types are chosen from the kind of claim unless you name them explicitly.",
		promptSnippet: "search_evidence — find cited evidence in datasheets, manuals, application notes and SDK code",
		parameters: searchParameters,
		async execute(toolCallId, params) {
			return runTool(host, "search_evidence", toolCallId, async () => {
				const target = requireTarget(host);
				const classification = classifyClaim(params.query);
				const packSourceTypes = params.sourceTypes ?? preferredSourceTypes(classification, sourceTypesFor);
				const corpusSourceTypes =
					packSourceTypes.length > 0
						? [...new Set(packSourceTypes.flatMap(corpusFiltersFor))].slice(0, 4)
						: undefined;

				const result = await host.retrieval.search({
					model: target.targetId,
					query: params.query,
					sourceTypes: corpusSourceTypes,
					topic: params.topic,
					sdkVersion: target.attributes.sdkVersion,
					limit: params.limit ?? 5,
				});

				const citations = result.results
					.map((hit) => {
						const locator = hitLocator(hit);
						if (!locator || !hit.source_path) {
							return undefined;
						}
						return buildCitation({
							host,
							toolCallId,
							relativePath: hit.source_path,
							contentHash: `section:${hit.source_path}:${locator.startLine}`,
							corpusSourceType: hit.source_type ?? hit.matched_source_type,
							sourceRevision: hit.sdk_version ?? hit.revision ?? null,
							locator,
							excerpt: hitExcerpt(hit),
						});
					})
					.filter((citation) => citation !== undefined);

				if (result.results.length === 0) {
					host.recordSignal({
						kind: "missing_knowledge",
						topic: params.topic ?? classification.claimClasses[0] ?? "unclassified",
						missingEvidence: [`${packSourceTypes.join("/") || "any source"}: nothing matched the query`],
						targetContext: target,
					});
				}

				const header = [
					`Target: ${target.label}`,
					`Claim classes: ${classification.claimClasses.join(", ") || "(unclassified — searched broadly)"}`,
					`Authoritative source types searched: ${packSourceTypes.join(", ") || "auto"}`,
					result.truncated ? "Results were truncated; narrow the query if you need more." : "",
				]
					.filter(Boolean)
					.join("\n");

				return {
					data: {
						results: result.results,
						claimClasses: classification.claimClasses,
						searchedSourceTypes: packSourceTypes,
					},
					citations,
					truncated: result.truncated,
					summary: `${header}\n\n${describeHits(result.results)}`,
				};
			});
		},
	});
}

const readParameters = Type.Object({
	path: Type.String({ description: "Corpus-relative path exactly as returned by search_evidence" }),
	startLine: Type.Integer({ minimum: 1 }),
	endLine: Type.Integer({ minimum: 1, description: `At most ${MAX_EVIDENCE_LINES} lines past startLine` }),
});

/**
 * Reads an exact, bounded range of an immutable source.
 *
 * This is the only way source bytes enter the answer, and it re-hashes the file
 * before returning: if a source changed since it was indexed, the read fails
 * rather than quoting text that no longer exists at that revision.
 */
export function createReadEvidenceRangeTool(host: PackHost) {
	return defineTool({
		name: "read_evidence_range",
		label: "Read evidence range",
		description: `Read an exact line range (at most ${MAX_EVIDENCE_LINES} lines) from a Raw Source found via search_evidence, and record it as a citation.`,
		promptSnippet: "read_evidence_range — read the exact lines behind a search hit",
		parameters: readParameters,
		async execute(toolCallId, params) {
			return runTool(host, "read_evidence_range", toolCallId, async () => {
				const target = requireTarget(host);
				const result = await host.retrieval.read({
					path: params.path,
					startLine: params.startLine,
					endLine: params.endLine,
				});
				const citation = buildCitation({
					host,
					toolCallId,
					relativePath: result.path,
					contentHash: result.content_sha256,
					corpusSourceType: undefined,
					sourceRevision: result.revision,
					locator: { kind: "lines", startLine: result.start_line, endLine: result.end_line },
					excerpt: result.text,
				});
				return {
					data: { read: result },
					citations: [citation],
					summary: `${result.path}:${result.start_line}-${result.end_line} (revision ${result.revision ?? "unspecified"}, target ${target.label})\n\n${result.text}`,
				};
			});
		},
	});
}

const dependencyParameters = Type.Object({
	symbol: Type.String({ description: "Function, macro, type or register name to expand" }),
	limit: Type.Optional(
		Type.Integer({ minimum: 1, maximum: 12, description: "Maximum related items per group (default 12)" }),
	),
});

/**
 * Expands a symbol into its definition, the code that references it, and the
 * examples that use it — in one call.
 *
 * Answering an API question well needs the neighbourhood, not just the signature.
 * Doing it as one bounded operation keeps the Agent from burning four of its
 * twelve tool calls rebuilding the same context by hand.
 */
export function createGetDependencyContextTool(host: PackHost) {
	return defineTool({
		name: "get_dependency_context",
		label: "Get dependency context",
		description: "Expand one SDK symbol into its definition, referencing code and example usages, bounded and cited.",
		promptSnippet: "get_dependency_context — expand a symbol into its definition, callers and examples",
		parameters: dependencyParameters,
		async execute(toolCallId, params) {
			return runTool(host, "get_dependency_context", toolCallId, async () => {
				const target = requireTarget(host);
				const result = await host.retrieval.dependencyContext({
					model: target.targetId,
					symbol: params.symbol,
					sdkVersion: target.attributes.sdkVersion,
					limit: params.limit,
				});

				const citations = [...result.definitions, ...result.references]
					.map((hit) => {
						const locator = hitLocator(hit);
						if (!locator || !hit.source_path) {
							return undefined;
						}
						return buildCitation({
							host,
							toolCallId,
							relativePath: hit.source_path,
							contentHash: `symbol:${hit.source_path}:${locator.startLine}`,
							corpusSourceType: "sdk_source",
							sourceRevision: hit.sdk_version ?? target.attributes.sdkVersion ?? null,
							locator,
							excerpt: hitExcerpt(hit),
						});
					})
					.filter((citation) => citation !== undefined);

				const summary = [
					`Symbol: ${result.symbol} (${result.family})`,
					"",
					"Definitions:",
					describeHits(result.definitions),
					"",
					"Referenced by:",
					describeHits(result.references),
					"",
					"Examples:",
					describeHits(result.examples),
				].join("\n");

				return { data: result, citations, truncated: result.truncated, summary };
			});
		},
	});
}
