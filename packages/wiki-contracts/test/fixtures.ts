import type { DomainPackManifest } from "../src/domain-pack.js";
import type { WikiRunEvent } from "../src/run-events.js";

export const domainPackManifestFixture: DomainPackManifest = {
	packId: "novosense-mcu-dsp",
	packVersion: "0.1.0",
	platformContractVersion: "1.0.0",
	label: "NOVOSENSE MCU / DSP",
	description: "Repository investigation guidance and Wiki templates.",
	sourceTypes: [
		{
			id: "sdk",
			label: "SDK",
			authoritativeFor: ["api"],
			versionedBySdk: true,
			paginated: false,
		},
	],
	targetAttributes: [{ key: "sdkVersion", label: "SDK version", required: false, isolating: true }],
	claimClasses: ["api"],
	registeredTools: ["bash", "read", "write", "edit"],
	wikiPageTemplates: [
		{
			id: "concept",
			label: "Concept",
			requiredFrontmatter: ["pageId", "title", "template", "corpusRevision", "sources", "updatedAt"],
			requiredSections: ["Overview", "Sources"],
		},
	],
	reviewScopes: [{ id: "sdk", label: "SDK", description: "SDK APIs and examples" }],
	upgradableFrom: [],
};

export const runEventSequenceFixture: readonly WikiRunEvent[] = [
	{ type: "run_start", runId: "run_1", seq: 0, sessionId: "session_1", at: "2026-07-25T02:15:00.000Z" },
	{
		type: "tool_start",
		runId: "run_1",
		seq: 1,
		toolCallId: "call_1",
		tool: "bash",
		argsSummary: 'command="rg ADC /corpus"',
		displayInput: "rg ADC /corpus",
		at: "2026-07-25T02:15:01.000Z",
	},
	{
		type: "tool_end",
		runId: "run_1",
		seq: 2,
		toolCallId: "call_1",
		tool: "bash",
		ok: true,
		durationMs: 42,
		truncated: false,
		outputPreview: "/corpus/manual.md:42:ADC",
		outputTruncated: false,
		at: "2026-07-25T02:15:01.100Z",
	},
	{ type: "text_delta", runId: "run_1", seq: 3, delta: "answer", at: "2026-07-25T02:15:02.000Z" },
	{
		type: "run_end",
		runId: "run_1",
		seq: 4,
		outcome: "completed",
		usage: { inputTokens: 1, outputTokens: 1, costUsd: 0, toolCalls: 1, durationMs: 1000 },
		at: "2026-07-25T02:15:03.000Z",
	},
];
