import { evaluateToolCall, type ToolError } from "@wiki-platform/contracts";
import type { TurnBudget } from "./turn-budget.js";

export interface ToolPolicyOptions {
	readonly pinnedCorpusRevision: string;
	readonly budget: TurnBudget;
	/** Called whenever a call is blocked, so the run's trace records the refusal. */
	readonly onBlocked?: (tool: string, error: ToolError) => void;
}

export interface BeforeToolCallContext {
	readonly toolCall: { readonly name?: string };
	readonly args: unknown;
}

export interface BeforeToolCallResult {
	readonly block?: boolean;
	readonly reason?: string;
}

/**
 * The outer of the platform's two tool gates.
 *
 * The Domain Pack installs the same `evaluateToolCall` in its `tool_call`
 * extension hook. Duplicating the check is deliberate: the inner gate can only
 * see calls that reached a registered pack tool, while this one sits on the agent
 * itself and therefore also catches anything a future pack, a future Pi version or
 * a bug in tool registration might expose. Both call the same pure function, so
 * they cannot disagree about what is allowed — only about what they can see.
 */
export function createToolPolicy(options: ToolPolicyOptions) {
	return async (context: BeforeToolCallContext): Promise<BeforeToolCallResult | undefined> => {
		const tool = context.toolCall?.name ?? "";
		const verdict = evaluateToolCall({
			tool,
			args: (context.args ?? {}) as Record<string, unknown>,
			pinnedCorpusRevision: options.pinnedCorpusRevision,
			toolCallsUsed: options.budget.toolCallsUsed,
			toolCallBudget: options.budget.toolCallBudget,
			remainingMs: options.budget.remainingMs(),
		});

		if (!verdict.allowed) {
			options.onBlocked?.(tool, verdict.error);
			return { block: true, reason: `${verdict.error.code}: ${verdict.error.message}` };
		}

		return undefined;
	};
}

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
 * The Retrieval Service already bounds each individual response; this bounds the
 * *sum*, which is what actually blows a context window. Replacing an over-budget
 * result with an error, rather than truncating it, keeps the model from
 * synthesizing over a silently amputated excerpt.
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
					text: `OUTPUT_BUDGET_EXCEEDED: this turn has already pulled in ${options.budget.outputBudgetBytes} bytes of tool output. Answer from the evidence you already have, or call report_unresolved.`,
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
