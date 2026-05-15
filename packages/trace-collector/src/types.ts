export type CaptureMode = "imported" | "wrapped" | "observed";
export type ThinkingAvailability = "available" | "protected" | "unavailable";
export type MemoryAvailability = "available" | "metadata_only" | "unavailable";

export interface ThreadRow {
	id: string;
	sourceAgent: string;
	captureMode: CaptureMode;
	title: string | null;
	userGoal: string | null;
	cwd: string | null;
	gitBranch: string | null;
	gitSha: string | null;
	startedAt: string;
	endedAt: string | null;
	thinkingAvailability: ThinkingAvailability;
	memoryAvailability: MemoryAvailability;
}

export interface RawEventRow {
	id: string;
	threadId: string;
	seq: number;
	eventType: string;
	payload: unknown;
	createdAt: string;
}

export interface NormalizedObservation {
	user_input: string | null;
	recent_dialogue: string[];
	retrieved_memory: string[];
	tool_context: Record<string, unknown>;
	workspace_context: Record<string, unknown>;
	env_context: Record<string, unknown>;
	external_context: Record<string, unknown>;
}
