import { isFlowControlError } from "@wiki-platform/contracts";
import { html, LitElement, nothing, type TemplateResult } from "lit";
import { property, state } from "lit/decorators.js";
import { unsafeHTML } from "lit/directives/unsafe-html.js";
import { marked } from "marked";
import type { PlatformApi, StoredMessage } from "../api.js";
import type { ChatState, RunState } from "../run-state.js";

function renderMarkdown(text: string): ReturnType<typeof unsafeHTML> {
	const html = marked.parse(text, { async: false }) as string;
	return unsafeHTML(html);
}

/**
 * The question-and-answer surface.
 *
 * Tool activity remains visible while Pi investigates the virtual repository.
 * Source provenance is rendered directly in the answer as path and line citations.
 */
export class ChatView extends LitElement {
	@property({ attribute: false }) chat!: ChatState;
	@property({ attribute: false }) api?: PlatformApi;
	@property({ type: Boolean }) busy = false;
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
				<div class="transcript">
					${this.chat.messages.map((message) => this.renderMessage(message))} ${this.renderLiveAnswer(run)}
					${this.renderError(run)} ${this.renderFeedback(run)}
				</div>
				${this.renderComposer(run)}
			</div>
		`;
	}

	private renderMessage(message: StoredMessage): TemplateResult {
		if (message.role === "assistant") {
			return html`<div class="message assistant">${renderMarkdown(message.content)}</div>`;
		}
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
				${run.streaming ? html`${renderMarkdown(run.answer)}<span aria-hidden="true">▌</span>` : renderMarkdown(run.answer)}
			</div>
		`;
	}

	private renderError(run: RunState): TemplateResult | typeof nothing {
		if (!run.error) {
			return nothing;
		}
		// These are the harness steering the Agent, not faults — the answer above is
		// real. Shown as a quiet note about completeness rather than a red banner
		// carrying a code the reader has no move against. The worker already filters
		// them out; this keeps the UI honest if one arrives by another path.
		if (isFlowControlError(run.error.code)) {
			return html`
				<div class="notice">
					<p>本轮读取已达到输出上限，以上回答基于已经检查的仓库内容。</p>
				</div>
			`;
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
