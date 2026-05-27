import type { AgentEvent } from "@earendil-works/pi-agent-core";
import type { AgentState } from "@earendil-works/pi-web-ui";
import type {
	DaemonEvent,
	ModelSelection,
	ModelSummary,
	SessionHistoryResponse,
	SessionStatus,
} from "../shared/types.js";
import {
	createRemoteSessionState,
	enqueueLocalPrompt,
	reduceDaemonEvent,
	updateRemoteSessionModel,
} from "./remote-session-reducer.js";

export class RemotePiAgentSession {
	private remoteState;
	private readonly listeners = new Set<(event: AgentEvent) => void>();
	private readonly daemonListeners = new Set<(event: DaemonEvent) => void>();
	private readonly socket: WebSocket;
	private readonly apiBaseUrl: string;
	private readonly paths: ScopedSessionPaths;
	private readonly models: ModelSummary[];

	constructor(
		workspaceId: string,
		sessionId: string,
		apiBaseUrl: string,
		initialHistory: SessionHistoryResponse,
		models: ModelSummary[],
	) {
		this.apiBaseUrl = apiBaseUrl.replace(/\/$/, "");
		this.paths = createScopedSessionPaths(workspaceId, sessionId);
		this.models = models;
		this.remoteState = createRemoteSessionState(initialHistory, models);
		this.socket = new WebSocket(this.toWebSocketUrl(this.paths.events));
		this.socket.addEventListener("message", (message) => {
			const event = parseDaemonEvent(message.data);
			if (!event) return;
			this.applyDaemonEvent(event);
		});
	}

	get state(): AgentState {
		return this.remoteState.agentState;
	}

	get status(): SessionStatus {
		return this.remoteState.status;
	}

	get timeline(): DaemonEvent[] {
		return this.remoteState.timeline;
	}

	subscribe(listener: (event: AgentEvent) => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	subscribeDaemon(listener: (event: DaemonEvent) => void): () => void {
		this.daemonListeners.add(listener);
		return () => this.daemonListeners.delete(listener);
	}

	async prompt(input: string): Promise<void> {
		this.remoteState = enqueueLocalPrompt(this.remoteState, input);
		this.notifyLastEvent();
		try {
			await this.post(this.paths.prompt, { prompt: input });
		} catch (error) {
			this.applyDaemonEvent({
				type: "runtime_error",
				sessionId: this.paths.sessionId,
				message: error instanceof Error ? error.message : String(error),
				status: "error",
			});
			throw error;
		}
	}

	abort(): void {
		void this.post(this.paths.abort, {});
	}

	async stop(): Promise<void> {
		await this.post(this.paths.stop, {});
	}

	async setModel(selection: ModelSelection): Promise<void> {
		await this.post(this.paths.model, selection);
		this.remoteState = updateRemoteSessionModel(this.remoteState, selection, this.models);
		this.notifyLastEvent();
	}

	close(): void {
		this.listeners.clear();
		this.daemonListeners.clear();
		this.socket.close();
	}

	private applyDaemonEvent(event: DaemonEvent): void {
		this.remoteState = reduceDaemonEvent(this.remoteState, event);
		for (const listener of this.daemonListeners) {
			listener(event);
		}
		this.notifyLastEvent();
	}

	private notifyLastEvent(): void {
		const event = this.remoteState.lastAgentEvent;
		if (!event) return;
		for (const listener of this.listeners) {
			listener(event);
		}
	}

	private async post(path: string, body: unknown): Promise<void> {
		const response = await fetch(`${this.apiBaseUrl}${path}`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(body),
		});
		if (!response.ok) {
			throw new Error(`Request failed: ${response.status} ${response.statusText}`);
		}
	}

	private toWebSocketUrl(path: string): string {
		const base = new URL(this.apiBaseUrl || window.location.origin, window.location.href);
		base.protocol = base.protocol === "https:" ? "wss:" : "ws:";
		base.pathname = path;
		base.search = "";
		return base.toString();
	}
}

export interface ScopedSessionPaths {
	sessionId: string;
	history: string;
	prompt: string;
	model: string;
	abort: string;
	stop: string;
	archive: string;
	restore: string;
	events: string;
}

export function createScopedSessionPaths(workspaceId: string, sessionId: string): ScopedSessionPaths {
	const base = `/api/workspaces/${encodeURIComponent(workspaceId)}/sessions/${encodeURIComponent(sessionId)}`;
	return {
		sessionId,
		history: `${base}/history`,
		prompt: `${base}/prompt`,
		model: `${base}/model`,
		abort: `${base}/abort`,
		stop: `${base}/stop`,
		archive: `${base}/archive`,
		restore: `${base}/restore`,
		events: `${base}/events`,
	};
}

function parseDaemonEvent(data: unknown): DaemonEvent | undefined {
	if (typeof data !== "string") return undefined;
	const value = JSON.parse(data) as unknown;
	if (!isRecord(value) || typeof value.type !== "string" || typeof value.sessionId !== "string") return undefined;
	if (typeof value.status !== "string") return undefined;
	return value as DaemonEvent;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}
