import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { evaluateToolCall, type ToolCallEvaluation } from "@wiki-platform/contracts";
import type { PackHost } from "./host.js";
import { createMcuDspTools } from "./tools/index.js";

export interface ExtensionBudget {
	/** Tool calls already spent this turn. */
	toolCallsUsed(): number;
	toolCallBudget(): number;
	remainingMs(): number;
	/** Called after a tool call is admitted, so the budget advances. */
	consume(): void;
}

export interface McuDspExtensionOptions {
	readonly host: PackHost;
	readonly budget: ExtensionBudget;
}

/**
 * The pack as a Pi Extension, injectable in-process.
 *
 * Registering the tools through `pi.registerTool` rather than handing the worker a
 * bare array is deliberate: it is Pi's own extension boundary, so the pack behaves
 * identically whether Pi discovered it from disk as a package or the worker
 * injected it. There is no second plugin system.
 *
 * The `tool_call` gate is the inner of two identical checks — the worker installs
 * the same `evaluateToolCall` on `agent.beforeToolCall`. Two enforcement points
 * sharing one pure function means neither can drift from the other.
 */
export function createMcuDspExtensionFactory(options: McuDspExtensionOptions) {
	return (pi: ExtensionAPI): void => {
		for (const tool of createMcuDspTools(options.host)) {
			pi.registerTool(tool);
		}

		pi.on("tool_call", (event) => {
			const evaluation: ToolCallEvaluation = {
				tool: event.toolName,
				args: (event.input ?? {}) as Record<string, unknown>,
				pinnedCorpusRevision: options.host.corpusRevision,
				toolCallsUsed: options.budget.toolCallsUsed(),
				toolCallBudget: options.budget.toolCallBudget(),
				remainingMs: options.budget.remainingMs(),
			};

			const verdict = evaluateToolCall(evaluation);
			if (!verdict.allowed) {
				return { block: true, reason: `${verdict.error.code}: ${verdict.error.message}` };
			}

			options.budget.consume();
			return undefined;
		});
	};
}
