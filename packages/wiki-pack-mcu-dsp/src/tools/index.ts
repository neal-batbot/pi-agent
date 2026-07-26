import { KNOWLEDGE_TOOL_NAMES } from "@wiki-platform/contracts";
import type { PackHost } from "../host.js";
import {
	createGetDependencyContextTool,
	createReadEvidenceRangeTool,
	createSearchEvidenceTool,
} from "./evidence-tools.js";
import { createReportUnresolvedTool } from "./report-unresolved.js";
import { createResolveTargetTool } from "./resolve-target.js";
import { createReadWikiPageTool, createSearchWikiTool, createWriteWikiPageTool } from "./wiki-tools.js";

export * from "./evidence-tools.js";
export * from "./report-unresolved.js";
export * from "./resolve-target.js";
export * from "./shared.js";
export * from "./wiki-tools.js";

/**
 * The pack's complete tool surface.
 *
 * The returned list is asserted against the platform's `KNOWLEDGE_TOOL_NAMES`
 * allowlist: a pack that grew an eighth tool, or renamed one, fails here rather
 * than at runtime inside a user's session.
 */
export function createMcuDspTools(host: PackHost) {
	const tools = [
		createResolveTargetTool(host),
		createSearchWikiTool(host),
		createReadWikiPageTool(host),
		createWriteWikiPageTool(host),
		createSearchEvidenceTool(host),
		createReadEvidenceRangeTool(host),
		createGetDependencyContextTool(host),
		createReportUnresolvedTool(host),
	];

	const names = tools.map((tool) => tool.name).sort();
	const expected = [...KNOWLEDGE_TOOL_NAMES].sort();
	if (names.join(",") !== expected.join(",")) {
		throw new Error(
			`Domain Pack tool surface [${names.join(", ")}] does not match the platform contract [${expected.join(", ")}]`,
		);
	}

	return tools;
}
