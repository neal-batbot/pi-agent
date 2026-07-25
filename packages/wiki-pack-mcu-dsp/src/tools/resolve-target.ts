import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { PackHost } from "../host.js";
import { buildTargetContext, normalizeModelInput } from "../target-normalizer.js";
import { runTool } from "./shared.js";

const parameters = Type.Object({
	model: Type.String({ description: "The device the user is asking about, e.g. NS800RT1025 or NS800RT1025-DQFCY2" }),
	sdkVersion: Type.Optional(Type.String({ description: "SDK version, only if the user named or confirmed one" })),
	revision: Type.Optional(Type.String({ description: "Document revision, only if the user named or confirmed one" })),
});

/**
 * Step one of every answer: establish what device, family and versions the
 * question is about.
 *
 * The tool reports `confirmed: false` and a list of clarifying questions instead
 * of choosing for the user. That is the point — an answer against the wrong SDK
 * version is indistinguishable from a correct one until it breaks on hardware.
 */
export function createResolveTargetTool(host: PackHost) {
	return defineTool({
		name: "resolve_target",
		label: "Resolve target",
		description:
			"Resolve the device the question is about into a confirmed Target Context (family, model, SDK version, document revision). " +
			"Call this before any other tool. If it returns clarifications, ask the user those questions instead of guessing.",
		promptSnippet: "resolve_target — confirm which device, family and versions the question is about",
		parameters,
		async execute(toolCallId, params) {
			return runTool(host, "resolve_target", toolCallId, async () => {
				const model = normalizeModelInput(params.model);
				const resolved = await host.retrieval.resolve({ model });
				const facets = await host.retrieval.facets({ model });
				const built = buildTargetContext({
					resolved,
					facets,
					corpusRevision: host.corpusRevision,
					requestedSdkVersion: params.sdkVersion,
					requestedRevision: params.revision,
				});

				host.setTarget(built.target);

				const summary = [
					`Target: ${built.target.label}`,
					`Family: ${built.target.attributes.family}`,
					`Document revision: ${built.target.sourceRevision}`,
					`SDK version: ${built.target.attributes.sdkVersion ?? "(not confirmed)"}`,
					`Confirmed: ${built.target.confirmed}`,
					built.clarifications.length > 0 ? `\nAsk the user:\n- ${built.clarifications.join("\n- ")}` : "",
					`\nAvailable document revisions: ${facets.revisions.join(", ") || "(none)"}`,
					`Available SDK versions: ${facets.sdk_versions.join(", ") || "(none)"}`,
				]
					.filter(Boolean)
					.join("\n");

				return {
					data: { target: built.target, clarifications: built.clarifications, facets },
					summary,
				};
			});
		},
	});
}
