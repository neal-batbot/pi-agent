import type { AgentEvent, AgentMessage, AgentToolCall } from "@earendil-works/pi-agent-core";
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
	private readonly locallyReplayedArtifactCalls = new Set<string>();
	private readonly pendingArtifactToolEnds = new Set<string>();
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
		const prompt = input.trim();
		if (!prompt) return;
		this.remoteState = enqueueLocalPrompt(this.remoteState, prompt);
		this.notifyLastEvent();
		try {
			await this.post(this.paths.prompt, { prompt });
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
		void this.post(this.paths.abort, {}).catch((error: unknown) => {
			this.applyDaemonEvent({
				type: "runtime_error",
				sessionId: this.paths.sessionId,
				message: error instanceof Error ? error.message : String(error),
				status: "error",
			});
		});
	}

	async stop(): Promise<void> {
		try {
			await this.post(this.paths.stop, {});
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

	async setModel(selection: ModelSelection): Promise<void> {
		try {
			await this.post(this.paths.model, selection);
		} catch (error) {
			this.applyDaemonEvent({
				type: "runtime_error",
				sessionId: this.paths.sessionId,
				message: error instanceof Error ? error.message : String(error),
				status: "error",
			});
			throw error;
		}
		this.remoteState = updateRemoteSessionModel(this.remoteState, selection, this.models);
		this.notifyLastEvent();
	}

	close(): void {
		this.listeners.clear();
		this.daemonListeners.clear();
		this.socket.close();
	}

	private applyDaemonEvent(event: DaemonEvent): void {
		if (event.sessionId !== this.paths.sessionId) return;
		this.remoteState = reduceDaemonEvent(this.remoteState, event);
		void this.replayPendingArtifactTools(event);
		for (const listener of this.daemonListeners) {
			listener(event);
		}
		this.notifyLastEvent();
	}

	private async replayPendingArtifactTools(event: DaemonEvent): Promise<void> {
		const toolEnd = getSuccessfulArtifactToolEnd(event);
		if (toolEnd) this.pendingArtifactToolEnds.add(toolEnd.toolCallId);
		if (this.pendingArtifactToolEnds.size === 0) return;
		const tool = this.remoteState.agentState.tools.find((candidate) => candidate.name === "artifacts");
		if (!tool) return;

		for (const toolCallId of Array.from(this.pendingArtifactToolEnds)) {
			if (this.locallyReplayedArtifactCalls.has(toolCallId)) {
				this.pendingArtifactToolEnds.delete(toolCallId);
				continue;
			}
			const toolCall = findArtifactToolCall(this.remoteState.agentState.messages, toolCallId);
			if (!toolCall) continue;
			this.pendingArtifactToolEnds.delete(toolCallId);
			this.locallyReplayedArtifactCalls.add(toolCallId);
			try {
				const params = tool.prepareArguments ? tool.prepareArguments(toolCall.arguments) : toolCall.arguments;
				await tool.execute(toolCall.id, params);
			} catch {
				// The remote result is already in AgentState; avoid surfacing a second UI-only failure.
			}
		}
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
			throw new Error(await readResponseErrorMessage(response));
		}
	}

	private toWebSocketUrl(path: string): string {
		const origin = this.apiBaseUrl || globalThis.location?.origin || "http://localhost";
		const href = globalThis.location?.href || origin;
		const base = new URL(origin, href);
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
	resumeInterrupted: string;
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
		resumeInterrupted: `${base}/resume-interrupted`,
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
	let value: unknown;
	try {
		value = JSON.parse(data) as unknown;
	} catch {
		return undefined;
	}
	if (!isRecord(value) || typeof value.type !== "string" || typeof value.sessionId !== "string") return undefined;
	if (!isSessionStatus(value.status)) return undefined;
	return value as DaemonEvent;
}

export interface ArtifactToolEnd {
	toolCallId: string;
}

export function getSuccessfulArtifactToolEnd(event: DaemonEvent): ArtifactToolEnd | undefined {
	if (event.type !== "agent_event") return undefined;
	if (!isRecord(event.event)) return undefined;
	if (event.event.type !== "tool_execution_end") return undefined;
	if (event.event.toolName !== "artifacts") return undefined;
	if (event.event.isError !== false) return undefined;
	if (typeof event.event.toolCallId !== "string") return undefined;
	return { toolCallId: event.event.toolCallId };
}

export function findArtifactToolCall(messages: readonly AgentMessage[], toolCallId: string): AgentToolCall | undefined {
	for (const message of messages) {
		if (message.role !== "assistant") continue;
		for (const content of message.content) {
			if (!isArtifactToolCall(content)) continue;
			if (content.id === toolCallId) return content;
		}
	}
	return undefined;
}

function isArtifactToolCall(value: unknown): value is AgentToolCall {
	return (
		isRecord(value) &&
		value.type === "toolCall" &&
		value.name === "artifacts" &&
		typeof value.id === "string" &&
		"arguments" in value
	);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function isSessionStatus(value: unknown): value is DaemonEvent["status"] {
	return value === "idle" || value === "streaming" || value === "stopped" || value === "error";
}

async function readResponseErrorMessage(response: Response): Promise<string> {
	const fallback = response.statusText
		? `Request failed: ${response.status} ${response.statusText}`
		: `Request failed: ${response.status}`;
	try {
		const value = (await response.json()) as unknown;
		if (isRecord(value) && typeof value.error === "string" && value.error.trim()) {
			return value.error;
		}
		return fallback;
	} catch {
		return fallback;
	}
}
