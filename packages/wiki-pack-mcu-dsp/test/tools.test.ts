import {
	evidenceCitationValidator,
	KNOWLEDGE_TOOL_NAMES,
	type ToolResponseEnvelope,
	toolResponseEnvelopeValidator,
} from "@wiki-platform/contracts";
import { RetrievalError } from "@wiki-platform/retrieval-client";
import { describe, expect, it } from "vitest";
import { createMcuDspTools } from "../src/tools/index.js";
import {
	confirmedTarget,
	FACETS_FIXTURE,
	FakeHost,
	RESOLVE_FIXTURE,
	type RetrievalStub,
	type WikiStub,
} from "./fake-host.js";

function toolsFor(retrieval: RetrievalStub = {}, wiki: WikiStub = {}) {
	const host = new FakeHost(retrieval, wiki);
	const tools = createMcuDspTools(host);
	const byName = new Map(tools.map((tool) => [tool.name, tool]));
	return { host, tools, byName };
}

async function call(
	tool: ReturnType<typeof createMcuDspTools>[number],
	params: Record<string, unknown>,
	toolCallId = "call-1",
) {
	const result = (await tool.execute(toolCallId, params as never, undefined, undefined, {} as never)) as {
		content: { type: string; text?: string }[];
		details: ToolResponseEnvelope;
		isError?: boolean;
	};
	return { result, envelope: result.details };
}

describe("tool surface", () => {
	it("registers exactly the contracted tools", () => {
		const { tools } = toolsFor();
		expect(tools.map((tool) => tool.name).sort()).toEqual([...KNOWLEDGE_TOOL_NAMES].sort());
	});

	it("exposes no shell, file or network tool", () => {
		const { tools } = toolsFor();
		for (const forbidden of ["bash", "read", "write", "edit", "grep", "find", "ls", "fetch"]) {
			expect(tools.map((tool) => tool.name)).not.toContain(forbidden);
		}
	});

	it("gives every tool a description the model can act on", () => {
		for (const tool of toolsFor().tools) {
			expect(tool.description.length).toBeGreaterThan(40);
			expect(tool.label.length).toBeGreaterThan(0);
		}
	});
});

describe("resolve_target", () => {
	const retrieval: RetrievalStub = {
		resolve: async () => RESOLVE_FIXTURE,
		facets: async () => FACETS_FIXTURE,
	};

	it("confirms an unambiguous target and stores it on the host", async () => {
		const { host, byName } = toolsFor(retrieval);
		const { envelope } = await call(byName.get("resolve_target")!, { model: "ns800rt1025" });
		expect(envelope.ok).toBe(true);
		expect(host.getTarget()?.targetId).toBe("NS800RT1025");
		expect(host.getTarget()?.confirmed).toBe(true);
	});

	it("returns clarifications rather than choosing an SDK version", async () => {
		const { byName } = toolsFor({
			...retrieval,
			facets: async () => ({ ...FACETS_FIXTURE, sdk_versions: ["V0.5.0", "V0.6.0_Beta"] }),
		});
		const { result, envelope } = await call(byName.get("resolve_target")!, { model: "NS800RT1025" });
		expect(envelope.ok).toBe(true);
		expect((envelope.data as { clarifications: string[] }).clarifications.length).toBeGreaterThan(0);
		expect(textOf(result)).toContain("Confirmed: false");
	});

	it("turns an unknown model into a coded error with suggestions", async () => {
		const { byName } = toolsFor({
			resolve: async () => {
				throw new RetrievalError("MODEL_NOT_FOUND", 'No indexed model matches "X"', 404, {
					suggestions: ["NS800RT1025-DQFCY2"],
				});
			},
		});
		const { result, envelope } = await call(byName.get("resolve_target")!, { model: "X" });
		expect(envelope.ok).toBe(false);
		expect(envelope.error?.code).toBe("MODEL_NOT_FOUND");
		expect(envelope.error?.remedies?.[0]).toContain("NS800RT1025-DQFCY2");
		expect(result.isError).toBe(true);
	});
});

describe("target gating", () => {
	const evidenceTools = ["search_evidence", "read_evidence_range", "get_dependency_context"];

	for (const name of evidenceTools) {
		it(`${name} refuses to run before a target is confirmed`, async () => {
			const { byName } = toolsFor();
			const { envelope } = await call(byName.get(name)!, {
				query: "x",
				path: "a.md",
				startLine: 1,
				endLine: 2,
				symbol: "s",
			});
			expect(envelope.ok).toBe(false);
			expect(envelope.error?.code).toBe("TARGET_UNRESOLVED");
		});
	}
});

describe("search_evidence", () => {
	const hit = {
		record_type: "section",
		matched_source_type: "datasheet",
		source_type: "datasheet",
		source_path: "NS800RT102x/datasheet.md",
		revision: "V1.0",
		start_line: 296,
		end_line: 300,
		title: "Absolute maximum ratings",
		content: "VDD max 3.6 V",
	};

	it("routes an electrical question at the datasheet, not the SDK", async () => {
		let seen: Record<string, unknown> | undefined;
		const { host, byName } = toolsFor({
			search: async (request) => {
				seen = request;
				return {
					model: "NS800RT1025",
					family: "NS800RT102x",
					searched_source_types: ["datasheet"],
					results: [hit],
					truncated: false,
				};
			},
		});
		host.setTarget(confirmedTarget());
		await call(byName.get("search_evidence")!, { query: "absolute maximum supply voltage" });
		expect(seen?.sourceTypes).toEqual(["datasheet"]);
	});

	it("records a contract-valid citation for every located hit", async () => {
		const { host, byName } = toolsFor({
			search: async () => ({
				model: "m",
				family: "f",
				searched_source_types: ["datasheet"],
				results: [hit],
				truncated: false,
			}),
		});
		host.setTarget(confirmedTarget());
		const { envelope } = await call(byName.get("search_evidence")!, { query: "voltage" });
		expect(envelope.citations).toHaveLength(1);
		expect(evidenceCitationValidator.validate(envelope.citations[0]).ok).toBe(true);
		expect(host.citations).toHaveLength(1);
		expect(envelope.citations[0].sourceType).toBe("datasheet");
		expect(envelope.citations[0].locator).toEqual({ kind: "lines", startLine: 296, endLine: 300 });
	});

	it("folds a fine-grained corpus source type into the pack's sdk type", async () => {
		const { host, byName } = toolsFor({
			search: async () => ({
				model: "m",
				family: "f",
				searched_source_types: ["sdk"],
				results: [{ ...hit, source_type: "driver_source", sdk_version: "V0.6.0_Beta", revision: null }],
				truncated: false,
			}),
		});
		host.setTarget(confirmedTarget());
		const { envelope } = await call(byName.get("search_evidence")!, { query: "ADC_Init" });
		expect(envelope.citations[0].sourceType).toBe("sdk");
		expect(envelope.citations[0].sourceRevision).toBe("V0.6.0_Beta");
	});

	it("emits an anonymized maintenance signal when nothing matches", async () => {
		const { host, byName } = toolsFor({
			search: async () => ({
				model: "m",
				family: "f",
				searched_source_types: ["datasheet"],
				results: [],
				truncated: false,
			}),
		});
		host.setTarget(confirmedTarget());
		await call(byName.get("search_evidence")!, { query: "absolute maximum supply voltage", topic: "power" });
		expect(host.signals).toHaveLength(1);
		expect(host.signals[0].kind).toBe("missing_knowledge");
		expect(host.signals[0].topic).toBe("power");
	});

	it("skips a hit that has no line locator rather than inventing one", async () => {
		const { byName, host } = toolsFor({
			search: async () => ({
				model: "m",
				family: "f",
				searched_source_types: ["sdk"],
				results: [
					{ record_type: "example", matched_source_type: "sdk", example: "adc_demo", directory: "examples/adc" },
				],
				truncated: false,
			}),
		});
		host.setTarget(confirmedTarget());
		const { envelope } = await call(byName.get("search_evidence")!, { query: "adc example" });
		expect(envelope.citations).toEqual([]);
		expect(envelope.ok).toBe(true);
	});
});

describe("read_evidence_range", () => {
	it("cites the hash the service actually read, not a guess", async () => {
		const { host, byName } = toolsFor({
			read: async () => ({
				path: "NS800RT102x/datasheet.md",
				revision: "V1.0",
				start_line: 296,
				end_line: 300,
				content_sha256: "a".repeat(64),
				text: "VDD max 3.6 V",
			}),
		});
		host.setTarget(confirmedTarget());
		const { envelope } = await call(byName.get("read_evidence_range")!, {
			path: "NS800RT102x/datasheet.md",
			startLine: 296,
			endLine: 300,
		});
		expect(envelope.citations[0].contentHash).toBe("a".repeat(64));
		expect(envelope.citations[0].boundedExcerpt).toBe("VDD max 3.6 V");
	});

	it("surfaces a rejected path as a coded error", async () => {
		const { host, byName } = toolsFor({
			read: async () => {
				throw new RetrievalError("PATH_REJECTED", "Only Corpus-relative paths are allowed", 400);
			},
		});
		host.setTarget(confirmedTarget());
		const { envelope } = await call(byName.get("read_evidence_range")!, {
			path: "../../etc/passwd",
			startLine: 1,
			endLine: 2,
		});
		expect(envelope.error?.code).toBe("PATH_REJECTED");
	});
});

describe("wiki tools", () => {
	it("returns Wiki hits and does not cite them as source evidence", async () => {
		const { byName, host } = toolsFor(
			{},
			{
				search: () => [
					{
						pageId: "peripheral/adc",
						title: "ADC",
						template: "peripheral",
						headingPath: "ADC > Trigger",
						snippet: "ePWM can trigger",
						score: 1,
					},
				],
			},
		);
		host.setTarget(confirmedTarget());
		const { envelope } = await call(byName.get("search_wiki")!, { query: "ADC trigger" });
		expect(envelope.ok).toBe(true);
		expect(envelope.citations).toEqual([]);
	});

	it("records a knowledge gap when the Wiki has nothing", async () => {
		const { byName, host } = toolsFor({}, { search: () => [] });
		host.setTarget(confirmedTarget());
		const { result } = await call(byName.get("search_wiki")!, { query: "ADC trigger source" });
		expect(host.signals[0].topic).toBe("adc-trigger-source");
		expect(textOf(result)).toContain("search_evidence");
	});
});

describe("write_wiki_page", () => {
	function validParams(overrides: Record<string, unknown> = {}) {
		return {
			pageId: "concept/adc",
			title: "ADC overview",
			template: "concept",
			body: "## Overview\n\nThe ADC converts analog inputs.\n\n## Sources\n\n- NS800RT102x_DevKit/datasheet.md",
			sources: ["NS800RT102x_DevKit/datasheet.md"],
			...overrides,
		};
	}

	it("commits a well-formed page through host.wiki.writePage", async () => {
		const { host, byName } = toolsFor();
		const { envelope } = await call(byName.get("write_wiki_page")!, validParams());

		expect(envelope.ok).toBe(true);
		expect(host.writtenPages).toHaveLength(1);
		expect(host.writtenPages[0].pageId).toBe("concept/adc");
		expect(host.writtenPages[0].body).toContain("The ADC converts analog inputs.");
	});

	it("fills corpusRevision and updatedAt from the host, not the model", async () => {
		const { host, byName } = toolsFor();
		// The model has no way to pass corpusRevision/updatedAt: the schema doesn't
		// accept them as parameters, so this proves they can only come from host.
		await call(byName.get("write_wiki_page")!, validParams());

		expect(host.writtenPages[0].frontmatter.corpusRevision).toBe(host.corpusRevision);
		expect(host.writtenPages[0].frontmatter.updatedAt).toBe(host.now());
	});

	it("rejects a page missing a section its template requires", async () => {
		const { host, byName } = toolsFor();
		const { envelope } = await call(
			byName.get("write_wiki_page")!,
			validParams({ body: "Just some prose with no headings at all." }),
		);

		expect(envelope.ok).toBe(false);
		expect(envelope.error?.code).toBe("INVALID_REQUEST");
		expect(envelope.error?.message).toContain("MISSING_SECTION");
		expect(host.writtenPages).toHaveLength(0);
	});

	it("rejects a template the Domain Pack does not declare", async () => {
		const { host, byName } = toolsFor();
		const { envelope } = await call(byName.get("write_wiki_page")!, validParams({ template: "not-a-real-template" }));

		expect(envelope.ok).toBe(false);
		expect(envelope.error?.code).toBe("INVALID_REQUEST");
		expect(envelope.error?.message).toContain("UNKNOWN_TEMPLATE");
		expect(host.writtenPages).toHaveLength(0);
	});

	it("rejects a target-specific template missing its required target key", async () => {
		const { host, byName } = toolsFor();
		const { envelope } = await call(
			byName.get("write_wiki_page")!,
			validParams({
				pageId: "model/ns800rt1025",
				template: "model",
				body: "## Overview\n\nBody.\n\n## Sources\n\n- a.md\n\n## Open questions\n\nNone.",
			}),
		);

		expect(envelope.ok).toBe(false);
		expect(envelope.error?.message).toContain("MISSING_FRONTMATTER_KEY");
		expect(host.writtenPages).toHaveLength(0);
	});

	it("accepts a target-specific template once target is supplied", async () => {
		const { host, byName } = toolsFor();
		const { envelope } = await call(
			byName.get("write_wiki_page")!,
			validParams({
				pageId: "model/ns800rt1025",
				template: "model",
				target: "NS800RT1025",
				body: "## Overview\n\nBody.\n\n## Sources\n\n- a.md\n\n## Open questions\n\nNone.",
			}),
		);

		expect(envelope.ok).toBe(true);
		expect(host.writtenPages[0].frontmatter.target).toBe("NS800RT1025");
	});
});

describe("report_unresolved", () => {
	it("records an anonymized signal and tells the model not to guess", async () => {
		const { host, byName } = toolsFor();
		host.setTarget(confirmedTarget());
		const { result, envelope } = await call(byName.get("report_unresolved")!, {
			reason: "The reference manual for this family is not in the corpus.",
			missingEvidence: ["reference_manual: ADC trigger source register field"],
			topic: "adc-trigger-source",
		});
		expect(envelope.ok).toBe(true);
		expect(host.signals[0]).toMatchObject({ kind: "missing_knowledge", topic: "adc-trigger-source" });
		expect(textOf(result)).toContain("do not offer a guess");
	});

	it("rewrites a topic that is actually the user's question", async () => {
		const { host, byName } = toolsFor();
		host.setTarget(confirmedTarget());
		await call(byName.get("report_unresolved")!, {
			reason: "no evidence",
			missingEvidence: ["datasheet: maximum operating temperature"],
			topic: "What is the maximum operating temperature of this chip?",
		});
		expect(host.signals[0].topic).toBe("datasheet-maximum-operating-temperature");
		expect(host.signals[0].topic).not.toContain("chip");
	});
});

describe("envelopes", () => {
	it("every tool result validates against the platform envelope contract", async () => {
		const { host, byName } = toolsFor({ resolve: async () => RESOLVE_FIXTURE, facets: async () => FACETS_FIXTURE });
		const { envelope } = await call(byName.get("resolve_target")!, { model: "NS800RT1025" });
		expect(toolResponseEnvelopeValidator.validate(envelope).ok).toBe(true);
		expect(envelope.corpusRevision).toBe(host.corpusRevision);
		expect(envelope.toolCallId).toBe("call-1");
	});
});

function textOf(result: { content: { type: string; text?: string }[] }): string {
	return result.content.map((part) => ("text" in part ? (part.text ?? "") : "")).join("\n");
}
