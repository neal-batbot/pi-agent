import type {
	DaemonEvent,
	ExtensionUiRequest,
	ModelSelection,
	SessionStatus,
	SessionSummary,
	Workspace,
} from "../shared/types.js";
import type { AgentRuntimeFactory, DaemonEventListener, RuntimeRecord } from "./types.js";

export const INTERNAL_WORKSPACE_ACTION_RETRY_PREFIX = "[pi-agent-web internal workspace action retry]";

export class SessionDaemon {
	private readonly runtimeFactory: AgentRuntimeFactory;
	private readonly runtimes = new Map<string, RuntimeRecord>();
	private readonly sessionStatuses = new Map<string, SessionStatus>();
	private readonly listeners = new Map<string, Set<DaemonEventListener>>();
	private readonly globalListeners = new Set<DaemonEventListener>();
	private readonly activeActionGuards = new Map<string, PromptActionGuard>();
	private readonly stoppedSessions = new Set<string>();
	private readonly selectedModels = new Map<string, ModelSelection>();
	private readonly promptGenerations = new Map<string, number>();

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

	subscribeAll(listener: DaemonEventListener): () => void {
		this.globalListeners.add(listener);
		return () => {
			this.globalListeners.delete(listener);
		};
	}

	getStatus(sessionId: string): SessionStatus {
		if (this.stoppedSessions.has(sessionId)) return "stopped";
		return this.sessionStatuses.get(sessionId) ?? this.runtimes.get(sessionId)?.status ?? "idle";
	}

	hasRuntime(sessionId: string): boolean {
		return this.runtimes.has(sessionId);
	}

	getRuntimeCount(): number {
		return this.runtimes.size;
	}

	async start(
		session: SessionSummary,
		workspace: Workspace,
		status: SessionStatus = "idle",
		isStillCurrent?: () => boolean,
	): Promise<boolean> {
		if (this.runtimes.has(session.id)) return true;
		const emit = (event: DaemonEvent) => this.emit(session.id, event);
		const runtime = await this.runtimeFactory({
			session,
			workspace,
			modelSelection: this.selectedModels.get(session.id),
			emit,
		});
		if (isStillCurrent && !isStillCurrent()) {
			await runtime.stop().catch(() => undefined);
			return false;
		}
		this.stoppedSessions.delete(session.id);
		this.runtimes.set(session.id, { runtime, status });
		this.sessionStatuses.set(session.id, status);
		this.emit(session.id, { type: "runtime_started", sessionId: session.id, status });
		return true;
	}

	async prompt(session: SessionSummary, workspace: Workspace, text: string): Promise<void> {
		const generation = this.nextPromptGeneration(session.id);
		const record = await this.preparePrompt(session, workspace, text, generation);
		await this.runPrompt(session.id, record, text, generation);
	}

	async enqueuePrompt(session: SessionSummary, workspace: Workspace, text: string): Promise<void> {
		const generation = this.nextPromptGeneration(session.id);
		this.stoppedSessions.delete(session.id);
		this.sessionStatuses.set(session.id, "streaming");
		this.emit(session.id, { type: "prompt_queued", sessionId: session.id, prompt: text, status: "streaming" });
		void this.runEnqueuedPrompt(session, workspace, text, generation).catch(() => undefined);
	}

	private async preparePrompt(
		session: SessionSummary,
		workspace: Workspace,
		text: string,
		generation: number,
	): Promise<RuntimeRecord> {
		const started = await this.start(session, workspace, "streaming", () =>
			this.isCurrentPromptGeneration(session.id, generation),
		);
		if (!started) {
			throw new Error("Prompt was aborted before the runtime started.");
		}
		const record = this.getRecord(session.id);
		record.status = "streaming";
		this.sessionStatuses.set(session.id, "streaming");
		this.emit(session.id, { type: "prompt_queued", sessionId: session.id, prompt: text, status: "streaming" });
		return record;
	}

	private async runEnqueuedPrompt(
		session: SessionSummary,
		workspace: Workspace,
		text: string,
		generation: number,
	): Promise<void> {
		try {
			const started = await this.start(session, workspace, "streaming", () =>
				this.isCurrentPromptGeneration(session.id, generation),
			);
			if (!started) return;
		} catch (error) {
			this.emitRuntimeError(session.id, error);
			return;
		}
		if (!this.isCurrentPromptGeneration(session.id, generation)) return;
		const record = this.getRecord(session.id);
		record.status = "streaming";
		this.sessionStatuses.set(session.id, "streaming");
		await this.runPrompt(session.id, record, text, generation).catch(() => undefined);
	}

	private async runPrompt(sessionId: string, record: RuntimeRecord, text: string, generation: number): Promise<void> {
		const guard = createPromptActionGuard(text);
		if (guard) {
			this.activeActionGuards.set(sessionId, guard);
		}
		try {
			await record.runtime.prompt(text);
			if (!this.isCurrentPromptGeneration(sessionId, generation)) return;
			if (guard && !guard.observedAction) {
				await this.retryRequiredWorkspaceAction(sessionId, record, text, guard);
			}
			record.status = "idle";
			this.sessionStatuses.set(sessionId, "idle");
			this.emit(sessionId, { type: "runtime_idle", sessionId, status: "idle" });
		} catch (error) {
			this.emitRuntimeError(sessionId, error);
			throw error;
		} finally {
			if (this.activeActionGuards.get(sessionId) === guard) {
				this.activeActionGuards.delete(sessionId);
			}
		}
	}

	private async retryRequiredWorkspaceAction(
		sessionId: string,
		record: RuntimeRecord,
		text: string,
		guard: PromptActionGuard,
	): Promise<void> {
		const retryPrompt = [
			INTERNAL_WORKSPACE_ACTION_RETRY_PREFIX,
			"The previous turn ended without calling a workspace action tool.",
			"The user's request requires a real workspace action, not a text-only promise.",
			"Call write, edit, or artifacts now to complete this request:",
			text,
		].join("\n\n");
		guard.retrying = true;
		this.emit(sessionId, {
			type: "prompt_queued",
			sessionId,
			prompt: retryPrompt,
			status: "streaming",
			visibility: "internal",
		});
		await record.runtime.prompt(retryPrompt);
		if (guard.observedAction) {
			return;
		}
		throw new Error(
			"Workspace action required, but the runtime completed without calling write, edit, or artifacts. No file or artifact was created.",
		);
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
		this.nextPromptGeneration(sessionId);
		const record = this.runtimes.get(sessionId);
		if (!record) {
			if (this.sessionStatuses.get(sessionId) === "streaming") {
				this.sessionStatuses.set(sessionId, "idle");
				this.emit(sessionId, { type: "runtime_aborted", sessionId, status: "idle" });
			}
			return;
		}
		await record.runtime.abort();
		record.status = "idle";
		this.sessionStatuses.set(sessionId, "idle");
		this.emit(sessionId, { type: "runtime_aborted", sessionId, status: "idle" });
	}

	async stop(sessionId: string): Promise<void> {
		this.nextPromptGeneration(sessionId);
		const record = this.runtimes.get(sessionId);
		if (!record) {
			if (this.sessionStatuses.get(sessionId) === "streaming") {
				this.sessionStatuses.set(sessionId, "stopped");
				this.stoppedSessions.add(sessionId);
				this.emit(sessionId, { type: "runtime_stopped", sessionId, status: "stopped" });
			}
			return;
		}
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

	private nextPromptGeneration(sessionId: string): number {
		const nextGeneration = (this.promptGenerations.get(sessionId) ?? 0) + 1;
		this.promptGenerations.set(sessionId, nextGeneration);
		return nextGeneration;
	}

	private isCurrentPromptGeneration(sessionId: string, generation: number): boolean {
		return this.promptGenerations.get(sessionId) === generation && !this.stoppedSessions.has(sessionId);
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
		const effectiveEvent = this.normalizeEvent(sessionId, event);
		const guard = this.activeActionGuards.get(sessionId);
		if (guard && isWorkspaceActionEvent(effectiveEvent)) {
			guard.observedAction = true;
		}
		for (const listener of this.globalListeners) {
			listener(effectiveEvent);
		}
		for (const listener of this.listeners.get(sessionId) ?? []) {
			listener(effectiveEvent);
		}
	}

	private normalizeEvent(sessionId: string, event: DaemonEvent): DaemonEvent {
		const guard = this.activeActionGuards.get(sessionId);
		if (!guard || !guard.retrying) return event;
		if (event.type !== "prompt_queued") return event;
		return { ...event, visibility: "internal" };
	}
}

interface PromptActionGuard {
	observedAction: boolean;
	retrying: boolean;
}

function createPromptActionGuard(text: string): PromptActionGuard | undefined {
	return requiresWorkspaceAction(text) ? { observedAction: false, retrying: false } : undefined;
}

function requiresWorkspaceAction(text: string): boolean {
	const normalized = text.trim().toLowerCase();
	if (normalized.length === 0) return false;
	return (
		/(创建|新建|写入|保存|生成|修改|更新|编辑).{0,30}(文件|网页|html|artifact|产物|看板|页面|组件|代码)/i.test(
			normalized,
		) || /(write|create|save|generate|update|edit).{0,40}(file|artifact|html|page|component|code)/i.test(normalized)
	);
}

function isWorkspaceActionEvent(event: DaemonEvent): boolean {
	if (event.type !== "agent_event" || !isRecord(event.event)) return false;
	const eventType = event.event.type;
	if (eventType !== "tool_execution_end" || event.event.isError !== false) return false;
	const toolName = event.event.toolName;
	return toolName === "write" || toolName === "edit" || toolName === "artifacts";
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}
