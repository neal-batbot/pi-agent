import type { DaemonEvent, ModelSelection, SessionStatus, SessionSummary, Workspace } from "../shared/types.js";

export type DaemonEventListener = (event: DaemonEvent) => void;

export interface AgentRuntime {
	prompt(text: string): Promise<void>;
	setModel(selection: ModelSelection): Promise<void>;
	abort(): Promise<void>;
	stop(): Promise<void>;
	reload(): Promise<void>;
}

export type AgentRuntimeFactory = (input: {
	session: SessionSummary;
	workspace: Workspace;
	modelSelection?: ModelSelection;
	emit: (event: DaemonEvent) => void;
}) => Promise<AgentRuntime>;

export interface RuntimeRecord {
	runtime: AgentRuntime;
	status: SessionStatus;
}
