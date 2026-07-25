import { html, LitElement, nothing, type TemplateResult } from "lit";
import { state } from "lit/decorators.js";
import { type HealthView, PlatformApi, type SessionSummary } from "./api.js";
import "./components/chat-view.js";
import "./components/wiki-browser.js";
import { appendLocalUserMessage, type ChatState, initialChatState, reduceRunEvent } from "./run-state.js";
import { RunStream } from "./sse-client.js";
import { chatStyles, evidenceStyles, shellStyles, themeStyles, wikiStyles } from "./styles.js";

type Workspace = "chat" | "wiki";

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
	@state() private needsToken = false;

	protected override createRenderRoot(): HTMLElement | DocumentFragment {
		return this;
	}

	override connectedCallback(): void {
		super.connectedCallback();
		injectStyles();
		void this.boot();
	}

	override disconnectedCallback(): void {
		super.disconnectedCallback();
		this.stream?.close();
	}

	override render(): TemplateResult {
		if (this.needsToken) {
			return this.renderTokenPrompt();
		}
		return html`
			<div class="topbar">
				<span class="brand">NOVOSENSE MCU / DSP 知识库</span>
				<nav>
					<button type="button" aria-current=${this.workspace === "chat" ? "page" : nothing} @click=${() => this.switchTo("chat")}>问答</button>
					<button type="button" aria-current=${this.workspace === "wiki" ? "page" : nothing} @click=${() => this.switchTo("wiki")}>知识库</button>
				</nav>
				<span class="spacer"></span>
				${
					this.health
						? html`<span class="meta"
							>${this.health.domainPack.id}@${this.health.domainPack.version} · 语料 ${this.health.corpusRevision.slice(0, 19)} · Agent
							${this.health.runtime.runningAgents}/${this.health.runtime.capacity}</span
						>`
						: nothing
				}
			</div>
			${this.notice ? html`<div class="banner error" style="margin:8px 16px">${this.notice}</div>` : nothing}
			<div class="workspace">
				<div class="sidebar">
					<header>
						<span>会话</span>
						<button type="button" @click=${() => this.createSession()}>新建</button>
					</header>
					<ul>
						${this.sessions.map(
							(session) => html`
								<li>
									<button type="button" aria-current=${session.id === this.currentSessionId ? "true" : nothing} @click=${() => this.openSession(session.id)}>
										${session.title || "未命名会话"}
									</button>
								</li>
							`,
						)}
					</ul>
					${
						this.currentSessionId
							? html`<div style="padding:8px"><button type="button" @click=${() => this.deleteCurrentSession()}>删除当前会话</button></div>`
							: nothing
					}
				</div>
				${this.workspace === "chat" ? this.renderChat() : html`<wiki-browser .api=${this.api}></wiki-browser>`}
			</div>
		`;
	}

	private renderChat(): TemplateResult {
		if (!this.currentSessionId) {
			return html`<div class="empty">新建一个会话开始提问。</div>`;
		}
		const session = this.sessions.find((candidate) => candidate.id === this.currentSessionId);
		return html`
			<wiki-chat
				.chat=${this.chat}
				.api=${this.api}
				.busy=${this.busy}
				.target=${session?.targetContext}
				.onSend=${(content: string) => this.send(content)}
				.onAbort=${() => this.abort()}
			></wiki-chat>
		`;
	}

	private renderTokenPrompt(): TemplateResult {
		return html`
			<div class="topbar"><span class="brand">NOVOSENSE MCU / DSP 知识库</span></div>
			<div class="empty">
				<p>这是一个受邀访问的知识库。请输入你的访问令牌。</p>
				<form
					@submit=${(event: Event) => {
						event.preventDefault();
						const input = (event.target as HTMLFormElement).elements.namedItem("token") as HTMLInputElement;
						this.api.setToken(input.value);
						this.needsToken = false;
						void this.boot();
					}}
				>
					<input name="token" type="password" aria-label="访问令牌" style="padding:8px;border-radius:8px;border:1px solid var(--border);background:var(--bg-inset);color:var(--text)" />
					<button type="submit" class="primary">进入</button>
				</form>
			</div>
		`;
	}

	private switchTo(workspace: Workspace): void {
		this.workspace = workspace;
	}

	private async boot(): Promise<void> {
		if (!this.api.hasToken) {
			this.needsToken = true;
			return;
		}
		try {
			this.health = await this.api.health();
			await this.refreshSessions();
			if (!this.currentSessionId && this.sessions.length > 0) {
				await this.openSession(this.sessions[0].id);
			}
		} catch (error) {
			if (error instanceof Error && error.message.includes("401")) {
				this.api.clearToken();
				this.needsToken = true;
				return;
			}
			this.notice = error instanceof Error ? error.message : String(error);
		}
	}

	private async refreshSessions(): Promise<void> {
		this.sessions = (await this.api.listSessions()).sessions;
	}

	private async createSession(): Promise<void> {
		const created = await this.api.createSession();
		await this.refreshSessions();
		await this.openSession(created.session.id);
	}

	private async openSession(sessionId: string): Promise<void> {
		this.stream?.close();
		this.currentSessionId = sessionId;
		const loaded = await this.api.getSession(sessionId);
		this.chat = initialChatState(loaded.messages);
	}

	private async deleteCurrentSession(): Promise<void> {
		if (!this.currentSessionId) {
			return;
		}
		await this.api.deleteSession(this.currentSessionId);
		this.currentSessionId = undefined;
		this.chat = initialChatState();
		await this.refreshSessions();
	}

	private async send(content: string): Promise<void> {
		if (!this.currentSessionId) {
			return;
		}
		this.notice = undefined;
		// Optimistic: the question appears immediately, because the round trip that
		// starts the turn is not the round trip that answers it.
		this.chat = appendLocalUserMessage(this.chat, content);
		this.busy = true;

		try {
			const { runId } = await this.api.sendMessage(this.currentSessionId, content);
			this.follow(runId);
		} catch (error) {
			this.busy = false;
			this.chat = { ...this.chat, run: { ...this.chat.run, streaming: false } };
			this.notice = error instanceof Error ? error.message : String(error);
		}
	}

	private follow(runId: string): void {
		this.stream?.close();
		this.stream = new RunStream({
			runId,
			urlFor: (id, lastEventId) => this.api.eventsUrl(id, lastEventId),
			onEvent: (event) => {
				this.chat = reduceRunEvent(this.chat, event);
			},
			onClose: (reason) => {
				this.busy = false;
				if (reason === "failed") {
					this.notice = "与服务器的连接中断，回答可能不完整。重新打开这个会话可以看到已保存的内容。";
				}
				void this.reloadAfterRun();
			},
		});
	}

	private async reloadAfterRun(): Promise<void> {
		if (!this.currentSessionId) {
			return;
		}
		// The server assembled and persisted the final answer; reloading replaces the
		// streamed fragment with the stored message and picks up the confirmed target.
		const loaded = await this.api.getSession(this.currentSessionId);
		this.chat = { messages: loaded.messages, run: { ...this.chat.run, answer: "" } };
		await this.refreshSessions();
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
	element.textContent = [themeStyles, shellStyles, chatStyles, evidenceStyles, wikiStyles]
		.map((sheet) => sheet.cssText)
		.join("\n");
	document.head.append(element);
}

customElements.define("wiki-app", WikiApp);
