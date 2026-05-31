import "@earendil-works/pi-web-ui";
import type { ChatPanel } from "@earendil-works/pi-web-ui";
import { html, LitElement, type PropertyValues, type TemplateResult } from "lit";
import type { SessionStatus, SessionSummary } from "../../shared/types.js";
import type { RemotePiAgentSession } from "../remote-session.js";
import { asWebUiAgentSession } from "../web-ui-session-adapter.js";
import { getSessionHostEmptyState } from "./session-host-state.js";

interface SessionOverviewStats {
	changedFileCount: number;
	activityEventCount: number;
}

export class PiAgentSessionHost extends LitElement {
	static properties = {
		remoteSession: { attribute: false },
		selectedSessionTitle: { attribute: false },
		selectedSessionStatus: { attribute: false },
		selectedWorkspacePath: { attribute: false },
		sessionHydrating: { attribute: false },
		hasInterruptedPrompt: { attribute: false },
		sessions: { attribute: false },
		selectedSessionId: { attribute: false },
		changedFileCount: { attribute: false },
		activityEventCount: { attribute: false },
		onOpenWorkbench: { attribute: false },
		onSessionAction: { attribute: false },
		onResumeInterrupted: { attribute: false },
		onSelectSession: { attribute: false },
		onModelSelect: { attribute: false },
	};

	remoteSession: RemotePiAgentSession | undefined;
	selectedSessionTitle = "";
	selectedSessionStatus: SessionStatus | "idle" = "idle";
	selectedWorkspacePath = "";
	sessionHydrating = false;
	hasInterruptedPrompt = false;
	sessions: SessionSummary[] = [];
	selectedSessionId = "";
	changedFileCount = 0;
	activityEventCount = 0;
	onOpenWorkbench: (panel: "overview") => void = () => {};
	onSessionAction: (action: "abort" | "stop") => void = () => {};
	onResumeInterrupted: () => void = () => {};
	onSelectSession: (sessionId: string) => void = () => {};
	onModelSelect: () => void = () => {};
	private configuredChatSession: RemotePiAgentSession | undefined;

	protected override createRenderRoot(): HTMLElement | DocumentFragment {
		return this;
	}

	protected override updated(changedProperties: PropertyValues<this>): void {
		if (changedProperties.has("remoteSession")) {
			this.configuredChatSession = undefined;
		}
		void this.configureChatPanel();
	}

	protected override render(): TemplateResult {
		return html`
			<div class="header">
				<div class="chat-title">
					<h2 class="truncate">${this.selectedSessionTitle || "No session selected"}</h2>
					<div class="muted truncate">${this.selectedWorkspacePath || "Add a project to begin"}</div>
				</div>
				<div class="chat-actions">
					<span class="chip ${this.selectedSessionStatus === "streaming" ? "live" : ""}">${this.selectedSessionStatus}</span>
					<button class="ghost" @click=${() => this.onOpenWorkbench("overview")}>Workbench</button>
					<button class="ghost" @click=${this.onResumeInterrupted} ?disabled=${!this.hasInterruptedPrompt}>Resume</button>
					<button class="ghost" @click=${() => this.onSessionAction("abort")} ?disabled=${!this.selectedSessionTitle}>Abort</button>
					<button class="ghost" @click=${() => this.onSessionAction("stop")} ?disabled=${!this.selectedSessionTitle}>Stop</button>
				</div>
			</div>
			${this.renderCenter()}
		`;
	}

	private renderCenter(): TemplateResult {
		if (!this.remoteSession) {
			const emptyState = getSessionHostEmptyState({
				selectedSessionTitle: this.selectedSessionTitle,
				isSessionHydrating: this.sessionHydrating,
			});
			return html`
				<section>
					${renderSessionOverview({
						sessions: this.sessions,
						selectedSessionId: this.selectedSessionId,
						stats: {
							changedFileCount: this.changedFileCount,
							activityEventCount: this.activityEventCount,
						},
						onSelectSession: this.onSelectSession,
					})}
					<div class="empty">
						<h2>${emptyState.title}</h2>
						<div>${emptyState.description}</div>
					</div>
				</section>
			`;
		}
		return html`
			<section class="agent-host">
				<pi-chat-panel></pi-chat-panel>
			</section>
		`;
	}

	private async configureChatPanel(): Promise<void> {
		const remoteSession = this.remoteSession;
		if (!remoteSession || this.configuredChatSession === remoteSession) return;
		await this.updateComplete;
		const chatPanel = this.querySelector("pi-chat-panel") as ChatPanel | null;
		if (!chatPanel) return;
		this.configuredChatSession = remoteSession;
		await chatPanel.setAgent(asWebUiAgentSession(remoteSession), {
			onApiKeyRequired: async () => true,
			onModelSelect: this.onModelSelect,
		});
		if (chatPanel.agentInterface) {
			chatPanel.agentInterface.enableAttachments = false;
			chatPanel.agentInterface.enableModelSelector = true;
			chatPanel.agentInterface.enableThinkingSelector = true;
		}
	}
}

function renderSessionOverview(options: {
	sessions: SessionSummary[];
	selectedSessionId: string;
	stats: SessionOverviewStats;
	onSelectSession: (sessionId: string) => void;
}): TemplateResult {
	if (options.sessions.length === 0) return html``;
	return html`
		<div class="overview-grid">
			${options.sessions.slice(0, 6).map(
				(session) => html`
					<button
						class="overview-card ${session.id === options.selectedSessionId ? "active" : ""}"
						@click=${() => options.onSelectSession(session.id)}
					>
						<div class="item-row">
							<strong class="truncate">${session.title}</strong>
							<span class="chip ${session.status === "streaming" ? "live" : ""}">${session.status}</span>
						</div>
						<div class="muted truncate">${session.model || "default model"}</div>
						<div class="inline-actions">
							<span class="chip">${options.stats.changedFileCount} files</span>
							<span class="chip">${options.stats.activityEventCount} events</span>
							<span class="chip">${session.archived ? "archived" : "active"}</span>
						</div>
					</button>
				`,
			)}
		</div>
	`;
}

customElements.define("pi-agent-session-host", PiAgentSessionHost);
