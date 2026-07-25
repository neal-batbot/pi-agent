import { defineTool } from "@earendil-works/pi-coding-agent";
import { containsLikelyUserProse } from "@wiki-platform/contracts";
import { Type } from "typebox";
import type { PackHost } from "../host.js";
import { runTool } from "./shared.js";

const parameters = Type.Object({
	reason: Type.String({
		description: "Why the available evidence is insufficient. Describe the gap, do not speculate about the answer.",
	}),
	missingEvidence: Type.Array(Type.String(), {
		minItems: 1,
		maxItems: 10,
		description: 'What was looked for and not found, e.g. "reference_manual: ADC trigger source register field".',
	}),
	topic: Type.String({
		description: 'Short kebab-case topic descriptor, e.g. "adc-trigger-source". Not the user\'s question.',
	}),
});

/**
 * The tool that makes "I don't know" a first-class outcome.
 *
 * Without it, an Agent that has run out of evidence has only one move left:
 * answer from model memory. That is precisely the failure this platform exists to
 * prevent, so reporting the gap is made cheap, explicit, and terminal — the run
 * ends here rather than drifting into speculation.
 *
 * The signal it emits is anonymized at creation: topic and missing-evidence
 * descriptors only, never the user's words. That is what lets it outlive a
 * deleted session and be shown to a Reviewer.
 */
export function createReportUnresolvedTool(host: PackHost) {
	return defineTool({
		name: "report_unresolved",
		label: "Report unresolved",
		description:
			"Declare that the available evidence cannot support a reliable answer. Call this instead of answering from memory. " +
			"Missing evidence means the question is unresolved — it never means the feature is unsupported.",
		promptSnippet: "report_unresolved — declare a question unresolved when evidence is insufficient",
		promptGuidelines: [
			"If you cannot cite a source for a material technical claim, call report_unresolved rather than stating the claim.",
			"Never infer a chip fact from general knowledge or from a different family or SDK version.",
		],
		parameters,
		async execute(toolCallId, params) {
			return runTool(host, "report_unresolved", toolCallId, async () => {
				const topic = normalizeTopic(params.topic, params.missingEvidence);
				host.recordSignal({
					kind: "missing_knowledge",
					topic,
					missingEvidence: params.missingEvidence.slice(0, 10).map((item) => item.slice(0, 200)),
					targetContext: host.getTarget(),
				});
				return {
					data: { unresolved: true, reason: params.reason, missingEvidence: params.missingEvidence, topic },
					summary: [
						"Recorded as unresolved. Tell the user plainly that the evidence is insufficient, list what is missing, and do not offer a guess.",
						`Missing: ${params.missingEvidence.join("; ")}`,
					].join("\n"),
				};
			});
		},
	});
}

/**
 * Keeps a topic descriptor machine-shaped.
 *
 * The model will sometimes hand back the user's sentence. Rewriting it into a
 * short slug is the last line of defence for the promise that signals carry no
 * conversation content.
 */
function normalizeTopic(topic: string, missingEvidence: readonly string[]): string {
	const slug = topic
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, "-")
		.replace(/^-+|-+$/g, "");
	if (slug.length > 0 && !containsLikelyUserProse(slug.replace(/-/g, " "))) {
		return slug.slice(0, 60);
	}
	const fallback = missingEvidence[0] ?? "unclassified";
	return fallback
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, "-")
		.replace(/^-+|-+$/g, "")
		.split("-")
		.slice(0, 4)
		.join("-")
		.slice(0, 60);
}
