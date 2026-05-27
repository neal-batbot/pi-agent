import type {
	DaemonEvent,
	ExtensionUiRequest,
	ModelSelection,
	SessionStatus,
	SessionSummary,
	Workspace,
} from "../shared/types.js";
import type { AgentRuntimeFactory, DaemonEventListener, RuntimeRecord } from "./types.js";

export class SessionDaemon {
	private readonly runtimeFactory: AgentRuntimeFactory;
	private readonly runtimes = new Map<string, RuntimeRecord>();
	private readonly sessionStatuses = new Map<string, SessionStatus>();
	private readonly listeners = new Map<string, Set<DaemonEventListener>>();
	private readonly stoppedSessions = new Set<string>();
	private readonly selectedModels = new Map<string, ModelSelection>();

	constructor(runtimeFactory: AgentRuntimeFactory) {
		this.runtimeFactory = runtimeFactory;
	}

	subscribe(sessionId: string, listener: DaemonEventListener): () => void {
		const listeners = this.listeners.get(sessionId) ?? new Set<DaemonEventListener>();
		listeners.add(listener);
		this.listeners.set(sessionId, listeners);
		return () => {
			listeners.delete(listener);
			if (listeners.size === 0) {
				this.listeners.delete(sessionId);
			}
		};
	}

	getStatus(sessionId: string): SessionStatus {
		if (this.stoppedSessions.has(sessionId)) return "stopped";
		return this.sessionStatuses.get(sessionId) ?? this.runtimes.get(sessionId)?.status ?? "idle";
	}

	async start(session: SessionSummary, workspace: Workspace, status: SessionStatus = "idle"): Promise<void> {
		if (this.runtimes.has(session.id)) return;
		const emit = (event: DaemonEvent) => this.emit(session.id, event);
		const runtime = await this.runtimeFactory({
			session,
			workspace,
			modelSelection: this.selectedModels.get(session.id),
			emit,
		});
		this.stoppedSessions.delete(session.id);
		this.runtimes.set(session.id, { runtime, status });
		this.sessionStatuses.set(session.id, status);
		this.emit(session.id, { type: "runtime_started", sessionId: session.id, status });
	}

	async prompt(session: SessionSummary, workspace: Workspace, text: string): Promise<void> {
		const record = await this.preparePrompt(session, workspace, text);
		await this.runPrompt(session.id, record, text);
	}

	async enqueuePrompt(session: SessionSummary, workspace: Workspace, text: string): Promise<void> {
		this.stoppedSessions.delete(session.id);
		this.sessionStatuses.set(session.id, "streaming");
		this.emit(session.id, { type: "prompt_queued", sessionId: session.id, prompt: text, status: "streaming" });
		void this.runEnqueuedPrompt(session, workspace, text).catch(() => undefined);
	}

	private async preparePrompt(session: SessionSummary, workspace: Workspace, text: string): Promise<RuntimeRecord> {
		await this.start(session, workspace, "streaming");
		const record = this.getRecord(session.id);
		record.status = "streaming";
		this.sessionStatuses.set(session.id, "streaming");
		this.emit(session.id, { type: "prompt_queued", sessionId: session.id, prompt: text, status: "streaming" });
		return record;
	}

	private async runEnqueuedPrompt(session: SessionSummary, workspace: Workspace, text: string): Promise<void> {
		try {
			await this.start(session, workspace, "streaming");
		} catch (error) {
			this.emitRuntimeError(session.id, error);
			return;
		}
		const record = this.getRecord(session.id);
		record.status = "streaming";
		this.sessionStatuses.set(session.id, "streaming");
		await this.runPrompt(session.id, record, text).catch(() => undefined);
	}

	private async runPrompt(sessionId: string, record: RuntimeRecord, text: string): Promise<void> {
		try {
			await record.runtime.prompt(text);
			record.status = "idle";
			this.sessionStatuses.set(sessionId, "idle");
		} catch (error) {
			this.emitRuntimeError(sessionId, error);
			throw error;
		}
	}

	async setModel(sessionId: string, selection: ModelSelection): Promise<void> {
		this.selectedModels.set(sessionId, selection);
		const record = this.runtimes.get(sessionId);
		if (record) {
			await record.runtime.setModel(selection);
		}
		this.emit(sessionId, {
			type: "agent_event",
			sessionId,
			event: { type: "model_selected", provider: selection.provider, id: selection.id },
			status: this.getStatus(sessionId),
		});
	}

	async abort(sessionId: string): Promise<void> {
		const record = this.runtimes.get(sessionId);
		if (!record) return;
		await record.runtime.abort();
		record.status = "idle";
		this.sessionStatuses.set(sessionId, "idle");
		this.emit(sessionId, { type: "runtime_aborted", sessionId, status: "idle" });
	}

	async stop(sessionId: string): Promise<void> {
		const record = this.runtimes.get(sessionId);
		if (!record) return;
		await record.runtime.stop();
		this.runtimes.delete(sessionId);
		this.sessionStatuses.set(sessionId, "stopped");
		this.stoppedSessions.add(sessionId);
		this.emit(sessionId, { type: "runtime_stopped", sessionId, status: "stopped" });
	}

	async reload(sessionId: string): Promise<void> {
		const record = this.runtimes.get(sessionId);
		if (!record) return;
		try {
			await record.runtime.reload();
			record.status = "idle";
			this.sessionStatuses.set(sessionId, "idle");
			this.emit(sessionId, {
				type: "agent_event",
				sessionId,
				event: { type: "resources_refreshed", reason: "reload" },
				status: "idle",
			});
		} catch (error) {
			this.emitRuntimeError(sessionId, error);
			throw error;
		}
	}

	emitExtensionUiRequest(request: ExtensionUiRequest): void {
		this.emit(request.sessionId, {
			type: "extension_ui_request",
			sessionId: request.sessionId,
			request,
			status: this.getStatus(request.sessionId),
		});
	}

	private getRecord(sessionId: string): RuntimeRecord {
		const record = this.runtimes.get(sessionId);
		if (!record) throw new Error(`Runtime not found: ${sessionId}`);
		return record;
	}

	private emitRuntimeError(sessionId: string, error: unknown): void {
		const record = this.runtimes.get(sessionId);
		if (record) record.status = "error";
		this.sessionStatuses.set(sessionId, "error");
		this.emit(sessionId, {
			type: "runtime_error",
			sessionId,
			message: error instanceof Error ? error.message : String(error),
			status: "error",
		});
	}

	private emit(sessionId: string, event: DaemonEvent): void {
		for (const listener of this.listeners.get(sessionId) ?? []) {
			listener(event);
		}
	}
}
