import { html, LitElement, nothing, type TemplateResult } from "lit";
import { state } from "lit/decorators.js";
import { type HealthView, PlatformApi, type SessionSummary } from "./api.js";
import "./components/chat-view.js";
import "./components/review-view.js";
import "./components/settings-view.js";
import "./components/wiki-browser.js";
import {
	appendLocalUserMessage,
	type ChatState,
	initialChatState,
	reduceRunEvent,
	replaceWithStoredMessages,
} from "./run-state.js";
import { presentSessions, relativeSessionTime } from "./session-presentation.js";
import { RunStream } from "./sse-client.js";
import {
	chatStyles,
	reviewStyles,
	settingsStyles,
	shellStyles,
	themeStyles,
	wikiStyles,
	workbenchStyles,
} from "./styles.js";

type Workspace = "chat" | "wiki" | "review" | "settings";

const WORKSPACE_LABELS: Record<Workspace, string> = {
	chat: "问答工作台",
	wiki: "知识库",
	review: "评审",
	settings: "设置",
};

/** The compact topbar cycles workspaces in this order. */
const WORKSPACE_CYCLE: readonly Workspace[] = ["chat", "wiki", "review", "settings"];

const NAVIGATOR_WIDTH_KEY = "wiki.navigatorWidth";
const NAVIGATOR_WIDTH_DEFAULT = 320;
const NAVIGATOR_WIDTH_MIN = 240;
const NAVIGATOR_WIDTH_MAX = 420;

function clampNavigatorWidth(width: number): number {
	return Math.min(NAVIGATOR_WIDTH_MAX, Math.max(NAVIGATOR_WIDTH_MIN, Math.round(width)));
}

function readStoredNavigatorWidth(): number {
	try {
		const stored = Number(window.localStorage.getItem(NAVIGATOR_WIDTH_KEY));
		return Number.isFinite(stored) && stored > 0 ? clampNavigatorWidth(stored) : NAVIGATOR_WIDTH_DEFAULT;
	} catch {
		return NAVIGATOR_WIDTH_DEFAULT;
	}
}

function nextWorkspace(current: Workspace): Workspace {
	const index = WORKSPACE_CYCLE.indexOf(current);
	return WORKSPACE_CYCLE[(index + 1) % WORKSPACE_CYCLE.length];
}

function persistNavigatorWidth(width?: number): void {
	try {
		if (width === undefined) {
			window.localStorage.removeItem(NAVIGATOR_WIDTH_KEY);
		} else {
			window.localStorage.setItem(NAVIGATOR_WIDTH_KEY, String(width));
		}
	} catch {
		// Private-mode storage failures only lose the remembered width.
	}
}

/**
 * The application shell.
 *
 * Two workspaces in Phase 1 — asking and browsing. The review console and the
 * operations view arrive with the phases that give them something to show; a tab
 * that opens onto an empty promise is worse than no tab.
 *
 * There is no model selector, no attachment button and no API-key dialog. Those
 * are not omissions: an ordinary user gets the platform's single configured model,
 * cannot upload sources, and never holds a provider key.
 */
export class WikiApp extends LitElement {
	private readonly api = new PlatformApi();
	private stream?: RunStream;

	@state() private workspace: Workspace = "chat";
	@state() private sessions: SessionSummary[] = [];
	@state() private currentSessionId?: string;
	@state() private chat: ChatState = initialChatState();
	@state() private health?: HealthView;
	@state() private busy = false;
	@state() private notice?: string;
	@state() private sessionQuery = "";
	@state() private navigatorOpen = false;
	@state() private railCollapsed = false;
	@state() private focusMode = false;
	@state() private navigatorWidth = NAVIGATOR_WIDTH_DEFAULT;
	@state() private titleDraft?: string;

	protected override createRenderRoot(): HTMLElement | DocumentFragment {
		return this;
	}

	override connectedCallback(): void {
		super.connectedCallback();
		injectStyles();
		this.navigatorWidth = readStoredNavigatorWidth();
		window.addEventListener("keydown", this.onGlobalKeydown);
		void this.boot();
	}

	override disconnectedCallback(): void {
		super.disconnectedCallback();
		window.removeEventListener("keydown", this.onGlobalKeydown);
		this.stopFollowing();
	}

	protected override updated(): void {
		this.toggleAttribute("data-rail-collapsed", this.railCollapsed);
		this.toggleAttribute("data-focus-mode", this.focusMode);
		this.style.setProperty("--navigator-width", `${this.navigatorWidth}px`);
	}

	private readonly onGlobalKeydown = (event: KeyboardEvent): void => {
		const mod = event.metaKey || event.ctrlKey;
		if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "b") {
			event.preventDefault();
			this.railCollapsed = !this.railCollapsed;
			return;
		}
		if (mod && !event.shiftKey && !event.altKey && event.key === ".") {
			event.preventDefault();
			this.focusMode = !this.focusMode;
			return;
		}
		if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "k") {
			event.preventDefault();
			this.focusSearch();
			return;
		}
		if (event.key === "Escape" && this.navigatorOpen) {
			this.navigatorOpen = false;
		}
	};

	private focusSearch(): void {
		// The drawer variants only apply on narrow screens; opening them is a no-op
		// on desktop where the lists are always visible.
		if (this.workspace === "chat") {
			this.navigatorOpen = true;
			this.focusMode = false;
		}
		requestAnimationFrame(() => {
			this.querySelector<HTMLInputElement>(".navigator-actions input, .wiki-search input")?.focus();
		});
	}

	override render(): TemplateResult {
		return html`
			${this.renderTopbar()}
			<header class="compact-topbar">
				<button type="button" class="compact-menu" aria-label="打开导航" @click=${() => {
					this.navigatorOpen = true;
				}}>会话</button>
				<span>${WORKSPACE_LABELS[this.workspace]}</span>
				<button type="button" class="compact-workspace" @click=${() => this.switchTo(nextWorkspace(this.workspace))}
					>${WORKSPACE_LABELS[nextWorkspace(this.workspace)]}</button
				>
			</header>
			${this.notice ? html`<div class="banner error app-notice" role="alert">${this.notice}</div>` : nothing}
			<div class="workspace ${this.workspace}-workspace">
				${this.renderRail()}
				${this.renderWorkspace()}
			</div>
		`;
	}

	private renderWorkspace(): TemplateResult {
		if (this.workspace === "wiki") {
			return html`<wiki-browser .api=${this.api}></wiki-browser>`;
		}
		if (this.workspace === "review") {
			return html`<wiki-review .api=${this.api} .onDecided=${() => void this.refreshHealth()}></wiki-review>`;
		}
		if (this.workspace === "settings") {
			return html`<wiki-settings .api=${this.api} .health=${this.health} .onBack=${() => this.switchTo("chat")}></wiki-settings>`;
		}
		return html`${this.renderSessionNavigator()}${this.renderChat()}`;
	}

	private renderTopbar(): TemplateResult {
		return html`
			<header class="app-topbar">
				<button
					type="button"
					class="topbar-toggle rail-toggle"
					aria-label="折叠侧栏"
					aria-pressed=${this.railCollapsed ? "true" : "false"}
					title="折叠侧栏 (⌘B)"
					@click=${() => {
						this.railCollapsed = !this.railCollapsed;
					}}
				>
					<span aria-hidden="true">▤</span>
				</button>
				<div class="top-brand"><span class="rail-mark">N</span><span>NOVOSENSE</span></div>
				<span class="top-crumb" aria-hidden="true">/</span>
				<span class="top-context">${WORKSPACE_LABELS[this.workspace]}</span>
				<span class="top-spacer"></span>
				<button
					type="button"
					class="topbar-toggle focus-toggle"
					aria-label="专注模式"
					aria-pressed=${this.focusMode ? "true" : "false"}
					title="专注模式 (⌘.)"
					@click=${() => {
						this.focusMode = !this.focusMode;
					}}
				>
					<span aria-hidden="true">◫</span>
				</button>
			</header>
		`;
	}

	private renderRail(): TemplateResult {
		return html`
			<aside class="app-rail" aria-label="工作区">
				<button type="button" class="rail-new primary" @click=${() => {
					this.switchTo("chat");
					void this.createSession();
				}}><span aria-hidden="true">＋</span>新建会话</button>
				<nav class="rail-nav">
					<button type="button" aria-current=${this.workspace === "chat" ? "page" : nothing} @click=${() => this.switchTo("chat")}>
						<span aria-hidden="true">◉</span>问答
						${this.sessions.length > 0 ? html`<small class="rail-count">${this.sessions.length}</small>` : nothing}
					</button>
					<button type="button" aria-current=${this.workspace === "wiki" ? "page" : nothing} @click=${() => this.switchTo("wiki")}>
						<span aria-hidden="true">▤</span>知识库
						${this.health && this.health.wiki.sections > 0 ? html`<small class="rail-count">${this.health.wiki.sections}</small>` : nothing}
					</button>
					<button type="button" aria-current=${this.workspace === "review" ? "page" : nothing} @click=${() => this.switchTo("review")}>
						<span aria-hidden="true">☑</span>评审
						${
							this.health?.wiki.pendingProposals
								? html`<small class="rail-count pending">${this.health.wiki.pendingProposals}</small>`
								: nothing
						}
					</button>
				</nav>
				<button type="button" class="rail-settings" aria-current=${this.workspace === "settings" ? "page" : nothing} @click=${() => this.switchTo("settings")}>
					<span aria-hidden="true">⚙</span>设置
				</button>
				${
					this.health
						? html`<div class="rail-status"><span class="status-dot" aria-hidden="true"></span><span>语料已连接</span><small>${this.health.runtime.runningAgents}/${this.health.runtime.capacity} Agent</small></div>`
						: nothing
				}
			</aside>
		`;
	}

	private renderSessionNavigator(): TemplateResult {
		const groups = presentSessions(this.sessions, this.sessionQuery);
		return html`
			<aside class="navigator" ?data-open=${this.navigatorOpen} aria-label="会话列表">
				<header class="navigator-header">
					<div><span class="eyebrow">问答记录</span><h1>所有会话</h1></div>
					<button type="button" class="navigator-close" aria-label="关闭会话列表" @click=${() => {
						this.navigatorOpen = false;
					}}>关闭</button>
				</header>
				<div class="navigator-actions">
					<button type="button" class="primary nav-new" @click=${() => this.createSession()}>新建会话</button>
					<input type="search" placeholder="筛选会话" aria-label="筛选会话" .value=${this.sessionQuery} @input=${(
						event: Event,
					) => {
						this.sessionQuery = (event.target as HTMLInputElement).value;
					}} />
				</div>
				<div class="session-list">
					${
						groups.length === 0
							? html`<p class="navigator-empty">${this.sessions.length === 0 ? "还没有会话。创建一个问题开始调查。" : "没有匹配的会话。"}</p>`
							: groups.map(
									(group) => html`
						<section class="session-group"><h2>${group.label}</h2><ul>${group.sessions.map(
							(session) => html`
							<li class="session-row"><button type="button" class="session-open" aria-current=${session.id === this.currentSessionId ? "true" : nothing} @click=${() => this.openSession(session.id)}>
								<span>${session.title || "未命名会话"}</span><small>${relativeSessionTime(session.updatedAt)}</small>
							</button><button type="button" class="session-delete" aria-label="删除会话：${session.title || "未命名会话"}" title="删除会话" @click=${() => this.deleteSession(session.id)}>✕</button></li>`,
						)}</ul></section>`,
								)
					}
				</div>
				<div
					class="panel-sash"
					role="separator"
					aria-orientation="vertical"
					aria-label="调整会话列表宽度"
					title="拖拽调整宽度，双击恢复默认"
					@pointerdown=${this.startNavigatorResize}
					@dblclick=${this.resetNavigatorWidth}
				></div>
			</aside>
		`;
	}

	private readonly startNavigatorResize = (event: PointerEvent): void => {
		event.preventDefault();
		const startX = event.clientX;
		const startWidth = this.navigatorWidth;
		this.toggleAttribute("data-resizing", true);
		const onMove = (moveEvent: PointerEvent): void => {
			this.navigatorWidth = clampNavigatorWidth(startWidth + (moveEvent.clientX - startX));
		};
		const onUp = (): void => {
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
			this.toggleAttribute("data-resizing", false);
			persistNavigatorWidth(this.navigatorWidth);
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
	};

	private readonly resetNavigatorWidth = (): void => {
		this.navigatorWidth = NAVIGATOR_WIDTH_DEFAULT;
		persistNavigatorWidth(undefined);
	};

	private renderChat(): TemplateResult {
		if (!this.currentSessionId) {
			return html`<main class="main-panel empty-panel"><div class="empty"><span class="eyebrow">调查工作台</span><h1>从一个器件问题开始</h1><p>新建会话后，Agent 会在已挂载的技术语料中调查并保留可追溯的过程。</p><button type="button" class="primary" @click=${() => this.createSession()}>新建会话</button></div></main>`;
		}
		return html`
			<main class="main-panel">
				<header class="main-header"><div><span class="eyebrow">当前会话</span>${this.renderSessionTitle()}</div><div class="main-actions"><button type="button" class="mobile-only" @click=${() => {
					this.navigatorOpen = true;
				}}>会话</button><button type="button" class="danger-action" @click=${() => this.deleteCurrentSession()}>删除</button></div></header>
				<wiki-chat .chat=${this.chat} .api=${this.api} .sessionId=${this.currentSessionId} .busy=${this.busy} .onSend=${(content: string) => this.send(content)} .onAbort=${() => this.abort()}></wiki-chat>
			</main>
		`;
	}

	private get currentSession(): SessionSummary | undefined {
		return this.sessions.find((session) => session.id === this.currentSessionId);
	}

	private renderSessionTitle(): TemplateResult {
		if (this.titleDraft === undefined) {
			return html`<h1 class="session-title" title="点击重命名" @click=${() => {
				this.titleDraft = this.currentSession?.title ?? "";
			}}>${this.currentSession?.title || "未命名会话"}</h1>`;
		}
		return html`<input
			class="session-title-input"
			aria-label="会话标题"
			.value=${this.titleDraft}
			@input=${(event: Event) => {
				this.titleDraft = (event.target as HTMLInputElement).value;
			}}
			@keydown=${(event: KeyboardEvent) => {
				if (event.key === "Enter") {
					void this.commitTitle();
				}
				if (event.key === "Escape") {
					this.titleDraft = undefined;
				}
			}}
			@blur=${() => void this.commitTitle()}
		/>`;
	}

	private async commitTitle(): Promise<void> {
		const sessionId = this.currentSessionId;
		const title = this.titleDraft?.trim();
		this.titleDraft = undefined;
		if (!sessionId || !title || title === this.currentSession?.title) {
			return;
		}
		try {
			await this.api.renameSession(sessionId, title);
			await this.refreshSessions();
		} catch (error) {
			this.notice = error instanceof Error ? error.message : String(error);
		}
	}

	private switchTo(workspace: Workspace): void {
		this.workspace = workspace;
		this.navigatorOpen = false;
	}

	private async boot(): Promise<void> {
		try {
			this.health = await this.api.health();
			await this.refreshSessions();
			if (!this.currentSessionId && this.sessions.length > 0) {
				await this.openSession(this.sessions[0].id);
			}
		} catch (error) {
			this.notice = error instanceof Error ? error.message : String(error);
		}
	}

	private async refreshSessions(): Promise<void> {
		this.sessions = (await this.api.listSessions()).sessions;
	}

	private async refreshHealth(): Promise<void> {
		try {
			this.health = await this.api.health();
		} catch {
			// The badge simply keeps its last value.
		}
	}

	private async createSession(): Promise<void> {
		const created = await this.api.createSession();
		await this.refreshSessions();
		await this.openSession(created.session.id);
	}

	private async openSession(sessionId: string): Promise<void> {
		this.stopFollowing();
		this.currentSessionId = sessionId;
		this.navigatorOpen = false;
		this.titleDraft = undefined;
		const loaded = await this.api.getSession(sessionId);
		if (this.currentSessionId !== sessionId) {
			return;
		}
		this.chat = initialChatState(loaded.messages);
	}

	private async deleteCurrentSession(): Promise<void> {
		if (this.currentSessionId) {
			await this.deleteSession(this.currentSessionId);
		}
	}

	private async deleteSession(sessionId: string): Promise<void> {
		if (this.currentSessionId === sessionId) {
			this.stopFollowing();
		}
		await this.api.deleteSession(sessionId);
		if (this.currentSessionId === sessionId) {
			this.currentSessionId = undefined;
			this.chat = initialChatState();
		}
		await this.refreshSessions();
	}

	private async send(content: string): Promise<void> {
		const sessionId = this.currentSessionId;
		if (!sessionId) {
			return;
		}
		this.notice = undefined;
		// Optimistic: the question appears immediately, because the round trip that
		// starts the turn is not the round trip that answers it.
		this.chat = appendLocalUserMessage(this.chat, content);
		this.busy = true;

		try {
			const { runId } = await this.api.sendMessage(sessionId, content);
			if (this.currentSessionId !== sessionId) {
				return;
			}
			this.follow(runId, sessionId);
			// The first question may have auto-titled the session.
			void this.refreshSessions();
		} catch (error) {
			if (this.currentSessionId !== sessionId) {
				return;
			}
			this.busy = false;
			this.chat = { ...this.chat, run: { ...this.chat.run, streaming: false } };
			this.notice = error instanceof Error ? error.message : String(error);
		}
	}

	private follow(runId: string, sessionId: string): void {
		this.stream?.close();
		let stream: RunStream;
		stream = new RunStream({
			runId,
			urlFor: (id, lastEventId) => this.api.eventsUrl(id, lastEventId),
			onEvent: (event) => {
				if (this.currentSessionId !== sessionId || this.stream !== stream) {
					return;
				}
				this.chat = reduceRunEvent(this.chat, event);
			},
			onClose: (reason) => {
				if (this.currentSessionId !== sessionId || this.stream !== stream) {
					return;
				}
				this.stream = undefined;
				this.busy = false;
				if (reason === "failed") {
					this.notice = "与服务器的连接中断，回答可能不完整。重新打开这个会话可以看到已保存的内容。";
				}
				void this.reloadAfterRun(sessionId, runId);
			},
		});
		this.stream = stream;
	}

	private async reloadAfterRun(sessionId: string, runId: string): Promise<void> {
		if (this.currentSessionId !== sessionId || this.chat.run.runId !== runId) {
			return;
		}
		// The server assembled and persisted the final answer; reloading replaces the
		// streamed fragment with the stored message.
		const loaded = await this.api.getSession(sessionId);
		if (this.currentSessionId !== sessionId) {
			return;
		}
		this.chat = replaceWithStoredMessages(this.chat, loaded.messages, runId);
		await this.refreshSessions();
	}

	private stopFollowing(): void {
		this.stream?.close();
		this.stream = undefined;
		this.busy = false;
	}

	private async abort(): Promise<void> {
		const runId = this.chat.run.runId;
		if (runId) {
			await this.api.abortRun(runId).catch(() => undefined);
		}
	}
}

let stylesInjected = false;

function injectStyles(): void {
	if (stylesInjected) {
		return;
	}
	stylesInjected = true;
	const element = document.createElement("style");
	element.textContent = [
		themeStyles,
		shellStyles,
		workbenchStyles,
		chatStyles,
		wikiStyles,
		settingsStyles,
		reviewStyles,
	]
		.map((sheet) => sheet.cssText)
		.join("\n");
	document.head.append(element);
}

customElements.define("wiki-app", WikiApp);
