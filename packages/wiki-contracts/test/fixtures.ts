import type { DomainPackManifest } from "../src/domain-pack.js";
import type { EvidenceCitation } from "../src/evidence.js";
import type { MaintenanceSignal } from "../src/maintenance.js";
import type { WikiProposal } from "../src/proposal.js";
import type { WikiRunEvent } from "../src/run-events.js";
import type { TargetContext } from "../src/target-context.js";
import type { ToolResponseEnvelope } from "../src/tools.js";

/**
 * Frozen example payloads — one per contract, as required by the Phase 0
 * acceptance criteria. They double as the regression fixtures every validator
 * test round-trips, so a contract cannot change shape unnoticed.
 */

export const targetContextFixture: TargetContext = {
	targetId: "NS800RT1025",
	label: "NS800RT1025 (NS800RT102x)",
	attributes: {
		family: "NS800RT102x",
		model: "NS800RT1025",
		sdkVersion: "260713",
	},
	sourceRevision: "260713",
	corpusRevision: "c6f0a1b2c3d4e5f60718293a4b5c6d7e",
	confirmed: true,
};

export const evidenceCitationFixture: EvidenceCitation = {
	citationId: "0195e2a1-7c00-7000-8000-0123456789ab",
	knowledgeSpaceId: "0195e2a1-7c01-7000-8000-0123456789ab",
	domainPackId: "novosense-mcu-dsp",
	domainPackVersion: "0.1.0",
	targetContext: targetContextFixture,
	sourceType: "datasheet",
	sourceRevision: "V1.0",
	relativePath: "NS800RT102x_DevKit_260713/NS800RT102x/datasheet & user_manual/NS800RT1025 数据手册_V1.0.md",
	contentHash: "ef08374330d00446e2536898cfc2cf528b5c3f885306e399904c0c11a75fbb3e",
	locator: { kind: "lines", startLine: 296, endLine: 312 },
	boundedExcerpt: "NS800RT1025-DQFCY2  LQFP-80  工业级",
	excerptTruncated: false,
	retrievalToolCallId: "call_7f3a",
	corpusRevision: "c6f0a1b2c3d4e5f60718293a4b5c6d7e",
	createdAt: "2026-07-25T02:15:00.000Z",
};

export const toolResponseEnvelopeFixture: ToolResponseEnvelope<{ hits: number }> = {
	ok: true,
	tool: "search_evidence",
	toolCallId: "call_7f3a",
	schemaVersion: 1,
	corpusRevision: "c6f0a1b2c3d4e5f60718293a4b5c6d7e",
	domainPackVersion: "0.1.0",
	data: { hits: 1 },
	citations: [evidenceCitationFixture],
	truncated: false,
	durationMs: 42,
};

export const domainPackManifestFixture: DomainPackManifest = {
	packId: "novosense-mcu-dsp",
	packVersion: "0.1.0",
	platformContractVersion: "1.0.0",
	label: "NOVOSENSE MCU / DSP",
	description:
		"Evidence rules, retrieval and Wiki templates for NOVOSENSE NS800RT MCU and DSP documentation and SDKs.",
	sourceTypes: [
		{
			id: "datasheet",
			label: "Datasheet",
			authoritativeFor: ["electrical", "package", "absolute_maximum", "model_specification"],
			versionedBySdk: false,
			paginated: false,
		},
		{
			id: "reference_manual",
			label: "Reference Manual",
			authoritativeFor: ["register", "peripheral_behavior", "hardware_procedure"],
			versionedBySdk: false,
			paginated: false,
		},
		{
			id: "application_note",
			label: "Application Note",
			authoritativeFor: ["recommended_procedure"],
			versionedBySdk: false,
			paginated: false,
		},
		{
			id: "sdk",
			label: "SDK",
			authoritativeFor: ["api", "macro", "driver_behavior", "example"],
			versionedBySdk: true,
			paginated: false,
		},
	],
	targetAttributes: [
		{ key: "family", label: "Family", required: true, isolating: true },
		{ key: "model", label: "Model", required: false, isolating: true },
		{ key: "sdkVersion", label: "SDK version", required: false, isolating: true },
	],
	claimClasses: [
		"electrical",
		"package",
		"absolute_maximum",
		"model_specification",
		"register",
		"peripheral_behavior",
		"hardware_procedure",
		"recommended_procedure",
		"api",
		"macro",
		"driver_behavior",
		"example",
	],
	registeredTools: [
		"resolve_target",
		"search_wiki",
		"read_wiki_page",
		"search_evidence",
		"read_evidence_range",
		"get_dependency_context",
		"report_unresolved",
	],
	wikiPageTemplates: [
		{
			id: "model",
			label: "Model page",
			requiredFrontmatter: ["pageId", "template", "target", "corpusRevision"],
			requiredSections: ["Overview", "Sources", "Open questions"],
		},
		{
			id: "peripheral",
			label: "Peripheral page",
			requiredFrontmatter: ["pageId", "template", "corpusRevision"],
			requiredSections: ["Overview", "Registers", "Sources"],
		},
	],
	reviewScopes: [
		{ id: "family-ns800rt", label: "NS800RT family", description: "Anything specific to the NS800RT device family" },
		{ id: "peripheral-adc", label: "ADC", description: "ADC peripheral behavior and registers" },
		{ id: "sdk", label: "SDK", description: "Driver APIs, macros and example code" },
		{
			id: "electrical",
			label: "Electrical characteristics",
			description: "Electrical limits, packaging and absolute maximum ratings",
		},
	],
	upgradableFrom: [],
	retrieval: { projectionId: "novosense-mcu-corpus", minimumCorpusSchemaVersion: 1 },
};

export const maintenanceSignalFixture: MaintenanceSignal = {
	signalId: "0195e2a1-7c02-7000-8000-0123456789ab",
	knowledgeSpaceId: "0195e2a1-7c01-7000-8000-0123456789ab",
	domainPackId: "novosense-mcu-dsp",
	domainPackVersion: "0.1.0",
	kind: "missing_knowledge",
	targetContext: targetContextFixture,
	topic: "adc-trigger-source",
	missingEvidence: ["reference_manual: ADC trigger source register field"],
	affectedPageIds: ["peripheral/adc"],
	weight: 3,
	dedupeKey:
		"0195e2a1-7c01-7000-8000-0123456789ab::novosense-mcu-dsp::missing_knowledge::NS800RT1025::adc-trigger-source",
	corpusRevision: "c6f0a1b2c3d4e5f60718293a4b5c6d7e",
	createdAt: "2026-07-25T02:15:00.000Z",
	lastSeenAt: "2026-07-25T04:02:00.000Z",
	status: "open",
};

export const wikiProposalFixture: WikiProposal = {
	proposalId: "0195e2a1-7c03-7000-8000-0123456789ab",
	batchId: "0195e2a1-7c04-7000-8000-0123456789ab",
	knowledgeSpaceId: "0195e2a1-7c01-7000-8000-0123456789ab",
	domainPackId: "novosense-mcu-dsp",
	domainPackVersion: "0.1.0",
	title: "Document ADC trigger sources for NS800RT102x",
	rationale: "Three independent sessions asked for ADC trigger configuration and no page covers it.",
	baseWikiRevision: "9d1f0c7",
	corpusRevision: "c6f0a1b2c3d4e5f60718293a4b5c6d7e",
	signalIds: [maintenanceSignalFixture.signalId],
	pageChanges: [
		{
			pageChangeId: "0195e2a1-7c05-7000-8000-0123456789ab",
			pageId: "peripheral/adc",
			templateId: "peripheral",
			kind: "update",
			diff: "@@ -12,6 +12,14 @@\n ## Registers\n+### Trigger sources\n",
			proposedContent: "---\npageId: peripheral/adc\n---\n## Overview\n",
			citationIds: [evidenceCitationFixture.citationId],
			reviewScopeIds: ["peripheral-adc", "family-ns800rt"],
		},
	],
	citations: [evidenceCitationFixture],
	lint: [],
	status: "pending_review",
	createdAt: "2026-07-25T05:00:00.000Z",
};

export const runEventSequenceFixture: readonly WikiRunEvent[] = [
	{ type: "run_start", runId: "run_1", seq: 0, sessionId: "session_1", at: "2026-07-25T02:15:00.000Z" },
	{
		type: "tool_start",
		runId: "run_1",
		seq: 1,
		toolCallId: "call_7f3a",
		tool: "search_evidence",
		argsSummary: 'query="ADC trigger"',
		at: "2026-07-25T02:15:01.000Z",
	},
	{
		type: "tool_end",
		runId: "run_1",
		seq: 2,
		toolCallId: "call_7f3a",
		tool: "search_evidence",
		ok: true,
		durationMs: 42,
		truncated: false,
		at: "2026-07-25T02:15:01.100Z",
	},
	{ type: "citation", runId: "run_1", seq: 3, citation: evidenceCitationFixture, at: "2026-07-25T02:15:01.200Z" },
	{ type: "text_delta", runId: "run_1", seq: 4, delta: "NS800RT1025 ", at: "2026-07-25T02:15:02.000Z" },
	{
		type: "run_end",
		runId: "run_1",
		seq: 5,
		outcome: "completed",
		usage: { inputTokens: 1200, outputTokens: 340, costUsd: 0.0042, toolCalls: 1, durationMs: 2100 },
		at: "2026-07-25T02:15:03.000Z",
	},
];
