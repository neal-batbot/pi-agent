import type { TurnBudget } from "./turn-budget.js";

export interface AfterToolCallContext {
	readonly toolCall: { readonly name?: string };
}

export interface AfterToolCallResult {
	readonly content?: { type: "text"; text: string }[];
	readonly isError?: boolean;
}

/**
 * Charges tool output against the turn's context budget.
 *
 * The VFS bounds each individual command; this bounds the *sum*, which is what
 * actually fills a context window. Replacing an over-budget result with an
 * explicit error avoids synthesis over a silently amputated excerpt.
 */
export function createOutputAccountant(options: { budget: TurnBudget; onExceeded?: (tool: string) => void }) {
	return async (
		context: AfterToolCallContext,
		result: { content?: unknown },
	): Promise<AfterToolCallResult | undefined> => {
		const size = estimateSize(result?.content);
		const withinBudget = options.budget.consumeOutput(size);
		if (withinBudget) {
			return undefined;
		}
		const tool = context.toolCall?.name ?? "";
		options.onExceeded?.(tool);
		return {
			content: [
				{
					type: "text",
					text:
						`OUTPUT_BUDGET_EXCEEDED: this turn has pulled in ${options.budget.outputBudgetBytes} bytes of tool output. ` +
						"Stop reading and answer now from the repository material already gathered, stating what is and is not covered.",
				},
			],
			isError: true,
		};
	};
}

function estimateSize(content: unknown): number {
	if (content === undefined || content === null) {
		return 0;
	}
	try {
		return Buffer.byteLength(JSON.stringify(content), "utf8");
	} catch {
		return 0;
	}
}
