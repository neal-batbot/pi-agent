/**
 * Maps Dify workflow node (title + type) to short CN narrative lines for the default "进展" view.
 * Falls back to a neutral expert-style line when unknown.
 */

function normToken(value: string): string {
	return value.trim().toLowerCase().replace(/\s+/g, " ");
}

export function narrativeKey(title: string, nodeType: string): string {
	return `${normToken(title)}|${normToken(nodeType)}`;
}

/** Running-phase copy (present tense). */
const RUNNING_NARRATIVE_CN: Record<string, string> = {
	[narrativeKey("用户输入", "start")]: "Parsed your goal and split retrieval paths",
	[narrativeKey("search memory", "http-request")]: "Searching prior clues and relevant context",
	[narrativeKey("get memory", "code")]: "Extracted high-signal snippets and denoising",
	[narrativeKey("intention", "llm")]: "Choosing the best retrieval strategy and angle",
	[narrativeKey("router", "if-else")]: "Selected execution branch and deep processing",
	[narrativeKey("direct", "llm")]: "Structuring evidence into actionable points",
	[narrativeKey("answer", "answer")]: "Drafting readable conclusions and next steps",
	[narrativeKey("Agent", "agent")]: "Agent running: multi-step retrieval and synthesis",
};

export function narrativeRunningLine(title: string, nodeType: string): string {
	const key = narrativeKey(title, nodeType);
	const mapped = RUNNING_NARRATIVE_CN[key];
	if (mapped) return mapped;

	const safeTitle = title.trim() || "current step";
	return `Running "${safeTitle}"`;
}
