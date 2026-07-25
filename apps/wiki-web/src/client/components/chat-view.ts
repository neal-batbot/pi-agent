import type { TargetContext } from "@wiki-platform/contracts";
import { html, LitElement, nothing, type TemplateResult } from "lit";
import { property, state } from "lit/decorators.js";
import type { PlatformApi, StoredMessage } from "../api.js";
import type { ChatState, RunState } from "../run-state.js";
import "./evidence-panel.js";

/**
 * The question-and-answer surface.
 *
 * Three things are always visible while an answer is being written: which target
 * it is being answered for, which tools are running, and which evidence has been
 * cited so far. Each exists because the corresponding failure is otherwise
 * invisible — an answer against the wrong device, an answer with no retrieval
 * behind it, and an answer whose citations never arrived all read like ordinary
 * prose.
 */
export class ChatView extends LitElement {
	@property({ attribute: false }) chat!: ChatState;
	@property({ attribute: false }) api?: PlatformApi;
	@property({ type: Boolean }) busy = false;
	@property({ attribute: false }) target?: TargetContext;
	@property({ attribute: false }) onSend?: (content: string) => void;
	@property({ attribute: false }) onAbort?: () => void;

	@state() private draft = "";
	@state() private feedbackSent?: string;

	protected override createRenderRoot(): HTMLElement | DocumentFragment {
		return this;
	}

	protected override updated(): void {
		const transcript = this.querySelector(".transcript");
		if (transcript) {
			transcript.scrollTop = transcript.scrollHeight;
		}
	}

	override render(): TemplateResult {
		const run = this.chat.run;
		return html`
			<div class="thread">
				${this.renderTargetBar()}
				<div class="transcript">
					${this.chat.messages.map((message) => this.renderMessage(message))} ${this.renderLiveAnswer(run)}
					${this.renderResolution(run)} ${this.renderUnresolved(run)} ${this.renderError(run)} ${this.renderFeedback(run)}
				</div>
				${this.renderComposer(run)}
			</div>
			<wiki-evidence-panel .citations=${run.citations} .api=${this.api}></wiki-evidence-panel>
		`;
	}

	private renderTargetBar(): TemplateResult {
		const target = this.target;
		if (!target) {
			return html`<div class="target-bar"><span>目标型号尚未确认——先问一个具体型号，Agent 会先跟你核对。</span></div>`;
		}
		return html`
			<div class="target-bar">
				<span class="chip ${target.confirmed ? "" : "unconfirmed"}">${target.label}</span>
				${Object.entries(target.attributes).map(([key, value]) => html`<span class="chip">${key}: ${value}</span>`)}
				<span class="chip">文档修订: ${target.sourceRevision}</span>
				${target.confirmed ? nothing : html`<span class="chip unconfirmed">待确认</span>`}
			</div>
		`;
	}

	private renderMessage(message: StoredMessage): TemplateResult {
		return html`<div class="message ${message.role}">${message.content}</div>`;
	}

	private renderLiveAnswer(run: RunState): TemplateResult | typeof nothing {
		if (!run.streaming && run.answer.length === 0) {
			return nothing;
		}
		return html`
			<div class="message assistant">
				${
					run.tools.length > 0
						? html`<div class="tool-strip">
							${run.tools.map((tool) => html`<span class="tool-card ${tool.status}" title=${tool.argsSummary}>${tool.tool}${tool.status === "ok" && tool.durationMs !== undefined ? ` · ${tool.durationMs}ms` : ""}</span>`)}
						</div>`
						: nothing
				}
				${run.queuePosition !== undefined ? html`<p class="empty">排队中，前面还有 ${run.queuePosition} 个请求。</p>` : nothing}
				${run.answer}${run.streaming ? html`<span aria-hidden="true">▌</span>` : nothing}
			</div>
		`;
	}

	private renderResolution(run: RunState): TemplateResult | typeof nothing {
		const resolution = run.targetResolution;
		if (!resolution || resolution.status === "resolved") {
			return nothing;
		}
		return html`
			<div class="banner">
				<h4>需要你确认目标</h4>
				${
					resolution.status === "ambiguous"
						? html`<p>${resolution.question}</p>`
						: html`<p>没有找到与「${resolution.query}」匹配的型号。${resolution.suggestions.length > 0 ? `你是不是指：${resolution.suggestions.join("、")}？` : ""}</p>`
				}
			</div>
		`;
	}

	private renderUnresolved(run: RunState): TemplateResult | typeof nothing {
		if (!run.unresolved) {
			return nothing;
		}
		// Shown as its own banner rather than folded into the prose: "we could not
		// find this" must not be skimmable as though it were an answer.
		return html`
			<div class="banner">
				<h4>未解决——证据不足</h4>
				<p>${run.unresolved.reason}</p>
				${
					run.unresolved.missingEvidence.length > 0
						? html`<ul>
							${run.unresolved.missingEvidence.map((item) => html`<li>${item}</li>`)}
						</ul>`
						: nothing
				}
				<p class="empty">缺少资料不代表器件不支持该功能。</p>
			</div>
		`;
	}

	private renderError(run: RunState): TemplateResult | typeof nothing {
		if (!run.error) {
			return nothing;
		}
		return html`
			<div class="banner error">
				<h4>${run.error.code}</h4>
				<p>${run.error.message}</p>
				${run.error.remedies?.length ? html`<ul>${run.error.remedies.map((remedy) => html`<li>${remedy}</li>`)}</ul>` : nothing}
			</div>
		`;
	}

	private renderFeedback(run: RunState): TemplateResult | typeof nothing {
		if (run.streaming || !run.runId || !run.outcome) {
			return nothing;
		}
		if (this.feedbackSent === run.runId) {
			return html`<div class="feedback">谢谢，反馈已记录。</div>`;
		}
		return html`
			<div class="feedback">
				<span>这个回答有帮助吗？</span>
				<button type="button" @click=${() => this.sendFeedback(run.runId!, "helpful")}>有帮助</button>
				<button type="button" @click=${() => this.sendFeedback(run.runId!, "not_helpful")}>没帮助</button>
				<button type="button" @click=${() => this.sendFeedback(run.runId!, "problem_report")}>报告问题</button>
			</div>
		`;
	}

	private renderComposer(run: RunState): TemplateResult {
		return html`
			<div class="composer">
				<textarea
					.value=${this.draft}
					placeholder="问一个关于 NS800RT 器件的问题，例如：NS800RT1025 有哪些封装？"
					aria-label="提问"
					@input=${(event: Event) => {
						this.draft = (event.target as HTMLTextAreaElement).value;
					}}
					@keydown=${(event: KeyboardEvent) => {
						if (event.key === "Enter" && !event.shiftKey) {
							event.preventDefault();
							this.send();
						}
					}}
				></textarea>
				${
					run.streaming
						? html`<button type="button" @click=${() => this.onAbort?.()}>中止</button>`
						: html`<button type="button" class="primary" ?disabled=${this.busy || this.draft.trim().length === 0} @click=${() => this.send()}>发送</button>`
				}
			</div>
		`;
	}

	private send(): void {
		const content = this.draft.trim();
		if (content.length === 0 || this.busy) {
			return;
		}
		this.draft = "";
		this.onSend?.(content);
	}

	private async sendFeedback(runId: string, rating: "helpful" | "not_helpful" | "problem_report"): Promise<void> {
		await this.api?.sendFeedback(runId, rating).catch(() => undefined);
		this.feedbackSent = runId;
	}
}

customElements.define("wiki-chat", ChatView);
