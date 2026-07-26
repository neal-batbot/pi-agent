export const DEFAULT_TURN_DEADLINE_MS = 120_000;
export const DEFAULT_OUTPUT_BUDGET_BYTES = 256 * 1024;

export interface TurnBudgetOptions {
	readonly deadlineMs?: number;
	readonly outputBudgetBytes?: number;
	/** Injected so tests do not depend on the clock. */
	readonly now?: () => number;
}

export interface BudgetSnapshot {
	readonly toolCallsUsed: number;
	readonly remainingMs: number;
	readonly outputBytesUsed: number;
	readonly outputBudgetBytes: number;
}

/**
 * The limits and metrics that describe one turn.
 *
 * Wall-clock and aggregate output remain bounded. Tool calls are counted for
 * observability, but are deliberately not capped: the VFS and execution limits
 * contain each operation, while the workflow skill decides when investigation is
 * complete.
 */
export class TurnBudget {
	readonly outputBudgetBytes: number;
	private readonly deadlineMs: number;
	private readonly clock: () => number;
	private startedAt: number;
	private toolCalls = 0;
	private outputBytes = 0;

	constructor(options: TurnBudgetOptions = {}) {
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
			remainingMs: this.remainingMs(),
			outputBytesUsed: this.outputBytes,
			outputBudgetBytes: this.outputBudgetBytes,
		};
	}
}
