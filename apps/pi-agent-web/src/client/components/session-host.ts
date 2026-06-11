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

const ACTIVE_COMPOSER_PLACEHOLDER = "Ask Pi Agent anything about this workspace...";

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
		selectedModelKey: { attribute: false },
		selectedWorkspaceAvailable: { attribute: false },
		sidebarCollapsed: { attribute: false },
		changedFileCount: { attribute: false },
		activityEventCount: { attribute: false },
		onOpenWorkbench: { attribute: false },
		onCreateSession: { attribute: false },
		onSessionAction: { attribute: false },
		onToggleSidebar: { attribute: false },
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
	selectedModelKey = "";
	selectedWorkspaceAvailable = false;
	sidebarCollapsed = false;
	changedFileCount = 0;
	activityEventCount = 0;
	onOpenWorkbench: (panel: "overview") => void = () => {};
	onCreateSession: () => void = () => {};
	onSessionAction: (action: "abort" | "stop") => void = () => {};
	onToggleSidebar: () => void = () => {};
	onResumeInterrupted: () => void = () => {};
	onSelectSession: (sessionId: string) => void = () => {};
	onModelSelect: () => void = () => {};
	private configuredChatSession: RemotePiAgentSession | undefined;
	private composerPlaceholderObserver: MutationObserver | undefined;

	protected override createRenderRoot(): HTMLElement | DocumentFragment {
		return this;
	}

	override disconnectedCallback(): void {
		this.composerPlaceholderObserver?.disconnect();
		this.composerPlaceholderObserver = undefined;
		super.disconnectedCallback();
	}

	protected override updated(changedProperties: PropertyValues<this>): void {
		if (changedProperties.has("remoteSession")) {
			this.configuredChatSession = undefined;
			this.composerPlaceholderObserver?.disconnect();
			this.composerPlaceholderObserver = undefined;
		}
		void this.configureChatPanel();
	}

	protected override render(): TemplateResult {
		return html`
			<div class="header ${this.sidebarCollapsed ? "sidebar-hidden" : ""}">
				${
					this.sidebarCollapsed
						? html`
								<div class="chat-identity sidebar-hidden">
									${this.renderSidebarToggle()}
									<div class="main-mark" aria-hidden="true">π</div>
									<div class="main-chat-title">
										<h2 class="truncate">Pi Agent Web</h2>
									</div>
								</div>
							`
						: html`
								<div class="chat-identity" aria-label="Pi Agent Web">
									<div class="main-mark" aria-hidden="true">π</div>
									<div class="main-chat-title">
										<h2 class="truncate">Pi Agent Web</h2>
									</div>
								</div>
							`
				}
				<div class="chat-actions">
					${this.renderStatusChip()}
					<button
						class="ghost workbench-trigger"
						title="Workbench"
						aria-label="Workbench"
						@click=${() => this.onOpenWorkbench("overview")}
					>
						<span class="dot-menu" aria-hidden="true"><span></span><span></span><span></span></span>
					</button>
					<button class="ghost model-settings" title="Models" aria-label="Models" @click=${this.onModelSelect}>
						Models
					</button>
					<button
						class="primary new-chat"
						title=${this.selectedWorkspaceAvailable ? "Create a new chat" : "Select a workspace first"}
						@click=${this.onCreateSession}
						?disabled=${!this.selectedWorkspaceAvailable}
					>
						New Chat
					</button>
					${this.renderRunControls()}
				</div>
			</div>
			${this.renderCenter()}
		`;
	}

	private renderSidebarToggle(): TemplateResult {
		return html`
			<button
				class="sidebar-toggle"
				title="Show sidebar"
				aria-label="Show sidebar"
				aria-expanded="false"
				@click=${this.onToggleSidebar}
			>
				<span class="hamburger" aria-hidden="true"><span></span><span></span><span></span></span>
			</button>
		`;
	}

	private renderStatusChip(): TemplateResult {
		if (this.selectedSessionStatus === "idle") return html``;
		return html`<span class="chip ${this.selectedSessionStatus === "streaming" ? "live" : ""}">${this.selectedSessionStatus}</span>`;
	}

	private renderRunControls(): TemplateResult {
		if (!this.selectedSessionTitle) return html``;
		if (this.selectedSessionStatus !== "streaming" && !this.hasInterruptedPrompt) return html``;
		return html`
			${this.hasInterruptedPrompt ? html`<button class="ghost" @click=${this.onResumeInterrupted}>Resume</button>` : ""}
			${
				this.selectedSessionStatus === "streaming"
					? html`
							<button class="ghost" @click=${() => this.onSessionAction("abort")}>Abort</button>
							<button class="ghost" @click=${() => this.onSessionAction("stop")}>Stop</button>
						`
					: ""
			}
		`;
	}

	private renderCenter(): TemplateResult {
		if (!this.remoteSession) {
			const emptyState = getSessionHostEmptyState({
				selectedSessionTitle: this.selectedSessionTitle,
				isSessionHydrating: this.sessionHydrating,
			});
			return html`
				<section class="empty-host">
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
						<div class="empty-mark" aria-hidden="true">π</div>
						<h2>${emptyState.title}</h2>
						<div class="empty-description">${emptyState.description}</div>
						<div class="composer-preview-shell" aria-hidden="true">
							<div class="composer-preview">
								<button class="composer-preview-add" aria-label="Add context" disabled></button>
								<div class="composer-placeholder"></div>
								<button class="composer-preview-send" aria-label="Send message" disabled></button>
							</div>
							<div class="composer-preview-footer">
								<span class="composer-preview-pill">${this.emptyComposerModelLabel}</span>
							</div>
						</div>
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
			chatPanel.agentInterface.enableThinkingSelector = false;
		}
		await chatPanel.updateComplete;
		this.syncActiveComposerPlaceholder(chatPanel);
		this.composerPlaceholderObserver?.disconnect();
		this.composerPlaceholderObserver = new MutationObserver(() => this.syncActiveComposerPlaceholder(chatPanel));
		this.composerPlaceholderObserver.observe(chatPanel, {
			childList: true,
			subtree: true,
			attributes: true,
			attributeFilter: ["placeholder"],
		});
	}

	private syncActiveComposerPlaceholder(chatPanel: ChatPanel): void {
		// Scope the lookup to the observed panel so a transiently coexisting
		// second panel (during session swap) can never receive the override.
		// The equality guard below is load-bearing: setting `placeholder`
		// retriggers this observer, and the guard is what breaks the loop.
		const textarea = chatPanel.querySelector("message-editor textarea") as HTMLTextAreaElement | null;
		if (!textarea) return;
		if (textarea.placeholder !== ACTIVE_COMPOSER_PLACEHOLDER) {
			textarea.placeholder = ACTIVE_COMPOSER_PLACEHOLDER;
		}
	}

	private get emptyComposerModelLabel(): string {
		if (!this.selectedModelKey) return "gpt-5.3-codex";
		const modelId = this.selectedModelKey.split("/").at(-1);
		return modelId || this.selectedModelKey;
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
