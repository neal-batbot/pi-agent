/** Wall-clock a single turn may occupy, from the design's launch safeguards. */
export const DEFAULT_TURN_DEADLINE_MS = 120_000;

/** Tool calls a single turn may make. */
export const DEFAULT_TOOL_CALL_BUDGET = 12;

/** Bytes of tool output a single turn may push into the model context. */
export const DEFAULT_OUTPUT_BUDGET_BYTES = 256 * 1024;

export interface TurnBudgetOptions {
	readonly deadlineMs?: number;
	readonly toolCallBudget?: number;
	readonly outputBudgetBytes?: number;
	/** Injected so tests do not depend on the clock. */
	readonly now?: () => number;
}

export interface BudgetSnapshot {
	readonly toolCallsUsed: number;
	readonly toolCallBudget: number;
	readonly remainingMs: number;
	readonly outputBytesUsed: number;
	readonly outputBudgetBytes: number;
}

/**
 * The three limits that keep one turn from consuming the host.
 *
 * They are enforced together because they fail together: a turn that loops on a
 * cheap tool exhausts calls, a turn waiting on a slow provider exhausts time, and
 * a turn that finds a huge file exhausts context. Each has a distinct error code
 * so the model can tell "stop searching and answer" from "you have run out of
 * time" — advice it can only act on if it knows which happened.
 */
export class TurnBudget {
	readonly toolCallBudget: number;
	readonly outputBudgetBytes: number;
	private readonly deadlineMs: number;
	private readonly clock: () => number;
	private startedAt: number;
	private toolCalls = 0;
	private outputBytes = 0;

	constructor(options: TurnBudgetOptions = {}) {
		this.toolCallBudget = options.toolCallBudget ?? DEFAULT_TOOL_CALL_BUDGET;
		this.outputBudgetBytes = options.outputBudgetBytes ?? DEFAULT_OUTPUT_BUDGET_BYTES;
		this.deadlineMs = options.deadlineMs ?? DEFAULT_TURN_DEADLINE_MS;
		this.clock = options.now ?? Date.now;
		this.startedAt = this.clock();
	}

	/** Resets the budget at the start of a turn. */
	begin(): void {
		this.startedAt = this.clock();
		this.toolCalls = 0;
		this.outputBytes = 0;
	}

	get toolCallsUsed(): number {
		return this.toolCalls;
	}

	get outputBytesUsed(): number {
		return this.outputBytes;
	}

	remainingMs(): number {
		return Math.max(0, this.deadlineMs - (this.clock() - this.startedAt));
	}

	elapsedMs(): number {
		return this.clock() - this.startedAt;
	}

	expired(): boolean {
		return this.remainingMs() <= 0;
	}

	consumeToolCall(): void {
		this.toolCalls += 1;
	}

	/** Records tool output. Returns false once the turn's output budget is spent. */
	consumeOutput(bytes: number): boolean {
		this.outputBytes += bytes;
		return this.outputBytes <= this.outputBudgetBytes;
	}

	outputExhausted(): boolean {
		return this.outputBytes > this.outputBudgetBytes;
	}

	snapshot(): BudgetSnapshot {
		return {
			toolCallsUsed: this.toolCalls,
			toolCallBudget: this.toolCallBudget,
			remainingMs: this.remainingMs(),
			outputBytesUsed: this.outputBytes,
			outputBudgetBytes: this.outputBudgetBytes,
		};
	}
}
