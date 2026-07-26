export interface ConversationTurn {
	readonly role: "user" | "assistant";
	readonly content: string;
}

/**
 * Roughly 6-8k tokens of mixed Chinese and English. Enough for several turns of
 * context without letting a long session double every answer's input cost.
 */
export const HISTORY_CHAR_BUDGET = 12_000;

/** Per-turn framing overhead counted against the budget. */
const TURN_OVERHEAD_CHARS = 8;

/**
 * Prepends prior turns of the session to the new question.
 *
 * The budget is spent from the newest turn backwards, so when a session grows
 * past the budget it is the oldest context that falls away. Formatted as a
 * quoted transcript rather than injected messages: the Agent's evidence
 * discipline (grep before asserting) must keep outranking anything it said
 * earlier, and a transcript marked "for context" states that relationship.
 */
export function composePromptWithHistory(
	history: readonly ConversationTurn[],
	prompt: string,
	charBudget = HISTORY_CHAR_BUDGET,
): string {
	const kept: ConversationTurn[] = [];
	let used = 0;
	for (let index = history.length - 1; index >= 0; index -= 1) {
		const turn = history[index];
		const cost = turn.content.length + TURN_OVERHEAD_CHARS;
		if (used + cost > charBudget) {
			break;
		}
		kept.push(turn);
		used += cost;
	}
	if (kept.length === 0) {
		return prompt;
	}

	const transcript = kept
		.reverse()
		.map((turn) => `[${turn.role === "user" ? "用户" : "回答"}] ${turn.content}`)
		.join("\n\n");
	return `以下是本会话此前的问答记录，仅用于理解上下文；回答仍须以当前仓库证据为准：\n\n${transcript}\n\n——历史结束。请回答用户的新问题：\n\n${prompt}`;
}
