import { isFlowControlError } from "@wiki-platform/contracts";
import { html, LitElement, nothing, type PropertyValues, type TemplateResult } from "lit";
import { property, state } from "lit/decorators.js";
import { unsafeHTML } from "lit/directives/unsafe-html.js";
import type { AttachmentSummary, CorpusExcerpt, PlatformApi, SettingsView, StoredMessage } from "../api.js";
import { renderMarkdownHtml } from "../markdown.js";
import { showStreamingCursor, toolCardPresentation, toolTracePresentation } from "../presentation.js";
import { type ChatState, type RunState, type ToolActivity, toolsFromRunEvents } from "../run-state.js";

function renderMarkdown(text: string): ReturnType<typeof unsafeHTML> {
	return unsafeHTML(renderMarkdownHtml(text, { citations: true }));
}

/**
 * The question-and-answer surface.
 *
 * Tool activity remains visible while Pi investigates the virtual repository.
 * Source provenance is rendered directly in the answer as path and line citations.
 */
/** Matches the server's per-file cap; checked here so oversize files fail before the upload. */
export const MAX_ATTACHMENT_BYTES = 128 * 1024;
const MAX_ATTACHMENTS = 8;

export class ChatView extends LitElement {
	@property({ attribute: false }) chat!: ChatState;
	@property({ attribute: false }) api?: PlatformApi;
	@property() sessionId?: string;
	@property({ type: Boolean }) busy = false;
	@property({ attribute: false }) onSend?: (content: string) => void;
	@property({ attribute: false }) onAbort?: () => void;

	@state() private draft = "";
	@state() private feedbackSent?: string;
	@state() private feedbackFailed?: string;
	@state() private atBottom = true;
	@state() private modelMenu?: SettingsView["models"];
	@state() private attachments: AttachmentSummary[] = [];
	@state() private attachmentError?: string;
	@state() private peek?: { citation: string; excerpt?: CorpusExcerpt; error?: string };
	private followTranscript = true;

	override connectedCallback(): void {
		super.connectedCallback();
		void this.loadModelMenu();
		void this.loadAttachments();
	}

	protected override createRenderRoot(): HTMLElement | DocumentFragment {
		return this;
	}

	protected override willUpdate(changedProperties: PropertyValues<this>): void {
		const previousChat = changedProperties.get("chat");
		if (previousChat && previousChat.messages !== this.chat.messages) {
			this.followTranscript = true;
			this.atBottom = true;
		}
		if (changedProperties.has("sessionId") && changedProperties.get("sessionId") !== undefined) {
			this.attachments = [];
			this.attachmentError = undefined;
			void this.loadAttachments();
		}
	}

	protected override updated(): void {
		const transcript = this.querySelector(".transcript");
		if (transcript && this.followTranscript) {
			transcript.scrollTop = transcript.scrollHeight;
		}
	}

	override render(): TemplateResult {
		const run = this.chat.run;
		return html`
			<div class="thread">
				<div class="transcript" @scroll=${this.updateTranscriptFollow} @click=${this.onTranscriptClick}>
					${this.chat.messages.map((message) => this.renderMessage(message))} ${this.renderLiveAnswer(run)}
					${this.renderError(run)} ${this.renderFeedback(run)}
				</div>
				${this.renderSourcePeek()}
				${
					this.atBottom
						? nothing
						: html`<button type="button" class="jump-latest" @click=${this.jumpToLatest}>
							<span aria-hidden="true">↓</span>回到最新
						</button>`
				}
				${this.renderComposer(run)}
			</div>
		`;
	}

	private renderMessage(message: StoredMessage): TemplateResult {
		if (message.role === "assistant") {
			const tools = message.toolEvents ? toolsFromRunEvents(message.toolEvents) : [];
			return this.renderAssistantMessage(message.content, tools, false);
		}
		return html`
			<article class="turn user-turn">
				<div class="turn-label">问题</div>
				<div class="message ${message.role}">${message.content}</div>
			</article>
		`;
	}

	private renderLiveAnswer(run: RunState): TemplateResult | typeof nothing {
		if (!run.streaming && run.answer.length === 0 && run.tools.length === 0) {
			return nothing;
		}
		return this.renderAssistantMessage(
			run.answer,
			run.tools,
			run.streaming,
			run.queuePosition,
			showStreamingCursor(run),
		);
	}

	private renderAssistantMessage(
		content: string,
		tools: readonly ToolActivity[],
		streaming: boolean,
		queuePosition?: number,
		showCursor = false,
	): TemplateResult {
		return html`
			<article class="turn assistant-turn">
				${tools.length > 0 ? this.renderToolTrace(tools, streaming) : nothing}
				<section class="answer">
					<div class="turn-label" aria-live="polite">${streaming ? "正在回答" : "回答"}</div>
					<div class="message assistant">
						${queuePosition !== undefined ? html`<p class="queue-status">排队中，前面还有 ${queuePosition} 个请求。</p>` : nothing}
						${renderMarkdown(content)}
						${showCursor ? html`<span class="streaming-cursor" aria-hidden="true">▌</span>` : nothing}
					</div>
				</section>
			</article>
		`;
	}

	private renderToolTrace(tools: readonly ToolActivity[], streaming: boolean): TemplateResult {
		const presentation = toolTracePresentation(tools, streaming);
		return html`
			<details class="tool-trace" ?open=${presentation.defaultOpen}>
				<summary class="trace-summary">
					<span class="trace-disclosure" aria-hidden="true"></span>
					<span>${presentation.summary}</span>
					<span class="trace-state">${streaming ? "进行中" : "已完成"}</span>
				</summary>
				<div class="tool-trace-list">${presentation.tools.map((tool) => this.renderTool(tool))}</div>
			</details>
		`;
	}

	private renderTool(tool: ToolActivity): TemplateResult {
		const presentation = toolCardPresentation(tool);
		const duration = tool.durationMs !== undefined && tool.durationMs > 0 ? ` · ${tool.durationMs}ms` : "";
		const outputClass = tool.outputPreview ? "" : "placeholder";

		return html`
			<details class="tool-call ${tool.status}" ?open=${tool.status === "running"}>
				<summary>
					<span class="tool-status" aria-hidden="true"></span>
					<span class="tool-name">${tool.tool}</span>
					${tool.displayInput.length > 0 ? html`<code>${tool.displayInput}</code>` : nothing}
					<span class="tool-meta">${presentation.status}${duration}</span>
				</summary>
				<div class="tool-body">
					${
						tool.tool === "bash"
							? html`
								<div class="terminal">
									<div class="terminal-label">命令与结果</div>
									<pre><span class="tool-prompt">&gt;</span> ${tool.displayInput || "等待命令"}<span class="terminal-output ${outputClass}">\n\n${presentation.output}</span></pre>
								</div>
							`
							: html`
								<div class="tool-section">
									<span>${presentation.inputLabel}</span>
									<pre class=${tool.displayInput ? "" : "placeholder"}>${tool.displayInput || "未提供"}</pre>
								</div>
								<div class="tool-section">
									<span>结果</span>
									<pre class=${outputClass}>${presentation.output}</pre>
								</div>
							`
					}
					${presentation.truncated ? html`<p class="tool-truncated">预览已截断，仅显示部分结果。</p>` : nothing}
				</div>
			</details>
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
				${this.feedbackFailed === run.runId ? html`<span class="feedback-error" role="alert">反馈提交失败，请重试。</span>` : nothing}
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
				${this.renderAttachments()}
				<div class="composer-bar">
					<input
						type="file"
						class="attachment-input"
						multiple
						hidden
						@change=${(event: Event) => {
							const input = event.target as HTMLInputElement;
							void this.addFiles([...(input.files ?? [])]);
							input.value = "";
						}}
					/>
					<button
						type="button"
						class="composer-attach"
						aria-label="上传附件"
						title="上传文本附件（日志、代码、寄存器 dump），Agent 调查时可读取"
						?disabled=${!this.sessionId || this.attachments.length >= MAX_ATTACHMENTS}
						@click=${() => this.querySelector<HTMLInputElement>(".attachment-input")?.click()}
					>
						<span aria-hidden="true">＋</span>
					</button>
					<span class="composer-hint">Enter 发送 · Shift+Enter 换行</span>
					<span class="composer-spacer"></span>
					${this.renderModelPicker(run)}
					${
						run.streaming
							? html`<button type="button" class="composer-send stop" aria-label="中止回答" title="中止回答" @click=${() => this.onAbort?.()}><span aria-hidden="true">■</span></button>`
							: html`<button type="button" class="composer-send" aria-label="发送" title="发送 (Enter)" ?disabled=${this.busy || this.draft.trim().length === 0} @click=${() => this.send()}><span aria-hidden="true">↑</span></button>`
					}
				</div>
			</div>
		`;
	}

	private readonly onTranscriptClick = (event: Event): void => {
		const citation = (event.target as HTMLElement).closest<HTMLButtonElement>("button.citation");
		if (!citation?.dataset.path) {
			return;
		}
		void this.openPeek(
			citation.textContent ?? citation.dataset.path,
			citation.dataset.path,
			citation.dataset.from ? Number(citation.dataset.from) : undefined,
			citation.dataset.to ? Number(citation.dataset.to) : undefined,
		);
	};

	private async openPeek(citation: string, path: string, from?: number, to?: number): Promise<void> {
		this.peek = { citation };
		try {
			const excerpt = await this.api?.corpusFile(path, from, to);
			if (this.peek?.citation === citation) {
				this.peek = { citation, excerpt };
			}
		} catch (error) {
			if (this.peek?.citation === citation) {
				this.peek = { citation, error: error instanceof Error ? error.message : String(error) };
			}
		}
	}

	private renderSourcePeek(): TemplateResult | typeof nothing {
		const peek = this.peek;
		if (!peek) {
			return nothing;
		}
		return html`
			<aside class="source-peek" aria-label="源文片段">
				<header class="source-peek-header">
					<code>${peek.citation}</code>
					<button type="button" class="source-peek-close" aria-label="关闭源文片段" @click=${() => {
						this.peek = undefined;
					}}>✕</button>
				</header>
				${peek.error ? html`<p class="source-peek-note">${peek.error}</p>` : nothing}
				${
					peek.excerpt
						? html`
							<div class="source-peek-body">
								<pre>${peek.excerpt.lines.map((line, index) => {
									const lineNo = peek.excerpt!.startLine + index;
									const cited =
										peek.excerpt!.citedFrom !== null &&
										lineNo >= (peek.excerpt!.citedFrom ?? 0) &&
										lineNo <= (peek.excerpt!.citedTo ?? peek.excerpt!.citedFrom ?? 0);
									return html`<span class="source-line ${cited ? "cited" : ""}"><span class="source-line-no">${lineNo}</span>${line}\n</span>`;
								})}</pre>
							</div>
							<footer class="source-peek-footer">共 ${peek.excerpt.totalLines} 行 · 语料只读</footer>
						`
						: peek.error
							? nothing
							: html`<p class="source-peek-note">正在读取…</p>`
				}
			</aside>
		`;
	}

	private renderAttachments(): TemplateResult | typeof nothing {
		if (this.attachments.length === 0 && !this.attachmentError) {
			return nothing;
		}
		return html`
			<div class="attachment-strip">
				${this.attachments.map(
					(attachment) => html`
						<span class="attachment-chip" title="已挂载为 /uploads/${attachment.filename}">
							<span class="attachment-name">${attachment.filename}</span>
							<small>${formatSize(attachment.sizeBytes)}</small>
							<button type="button" class="attachment-remove" aria-label="删除附件 ${attachment.filename}" @click=${() => this.removeAttachment(attachment.id)}>✕</button>
						</span>
					`,
				)}
				${this.attachmentError ? html`<span class="attachment-error" role="alert">${this.attachmentError}</span>` : nothing}
			</div>
		`;
	}

	/** Reads each file as text and uploads it; also the seam the tests drive. */
	async addFiles(files: readonly File[]): Promise<void> {
		const sessionId = this.sessionId;
		if (!sessionId || files.length === 0) {
			return;
		}
		this.attachmentError = undefined;
		for (const file of files) {
			if (file.size > MAX_ATTACHMENT_BYTES) {
				this.attachmentError = `「${file.name}」超过 ${MAX_ATTACHMENT_BYTES / 1024} KiB 上限，未上传。`;
				continue;
			}
			try {
				const content = await readFileText(file);
				await this.api?.uploadAttachment(sessionId, file.name, content);
			} catch (error) {
				this.attachmentError = error instanceof Error ? error.message : String(error);
			}
		}
		await this.loadAttachments();
	}

	private async removeAttachment(attachmentId: string): Promise<void> {
		if (!this.sessionId) {
			return;
		}
		try {
			await this.api?.deleteAttachment(this.sessionId, attachmentId);
		} catch (error) {
			this.attachmentError = error instanceof Error ? error.message : String(error);
		}
		await this.loadAttachments();
	}

	private async loadAttachments(): Promise<void> {
		const sessionId = this.sessionId;
		if (!sessionId) {
			return;
		}
		try {
			const loaded = (await this.api?.listAttachments(sessionId))?.attachments ?? [];
			if (this.sessionId === sessionId) {
				this.attachments = loaded;
			}
		} catch {
			// The strip simply stays empty; uploading will surface a real error.
		}
	}

	private renderModelPicker(run: RunState): TemplateResult | typeof nothing {
		if (!this.modelMenu || this.modelMenu.available.length === 0) {
			return nothing;
		}
		return html`
			<select
				class="composer-model"
				aria-label="回答模型"
				title="回答模型，下一问生效"
				.value=${this.modelMenu.selected}
				?disabled=${run.streaming}
				@change=${(event: Event) => this.selectModel((event.target as HTMLSelectElement).value)}
			>
				${this.modelMenu.available.map(
					(model) =>
						html`<option value=${model.id} ?selected=${model.id === this.modelMenu?.selected}>${model.label}</option>`,
				)}
			</select>
		`;
	}

	private async loadModelMenu(): Promise<void> {
		try {
			this.modelMenu = (await this.api?.getSettings())?.models;
		} catch {
			// The picker is a convenience; without it the composer still sends.
		}
	}

	private async selectModel(modelId: string): Promise<void> {
		if (!this.modelMenu || this.modelMenu.selected === modelId) {
			return;
		}
		const previous = this.modelMenu;
		this.modelMenu = { ...previous, selected: modelId };
		try {
			this.modelMenu = (await this.api?.saveSettings(modelId))?.models ?? previous;
		} catch {
			this.modelMenu = previous;
		}
	}

	private send(): void {
		const content = this.draft.trim();
		if (content.length === 0 || this.busy) {
			return;
		}
		this.followTranscript = true;
		this.draft = "";
		this.onSend?.(content);
	}

	private async sendFeedback(runId: string, rating: "helpful" | "not_helpful" | "problem_report"): Promise<void> {
		this.feedbackFailed = undefined;
		try {
			const result = await this.api?.sendFeedback(runId, rating);
			if (!result?.recorded) {
				throw new Error("Feedback was not recorded");
			}
			this.feedbackSent = runId;
		} catch {
			this.feedbackFailed = runId;
		}
	}

	private updateTranscriptFollow(): void {
		const transcript = this.querySelector(".transcript");
		if (transcript) {
			this.followTranscript = transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight <= 64;
			this.atBottom = this.followTranscript;
		}
	}

	private readonly jumpToLatest = (): void => {
		const transcript = this.querySelector(".transcript");
		if (transcript) {
			transcript.scrollTo({ top: transcript.scrollHeight, behavior: "smooth" });
		}
		this.followTranscript = true;
		this.atBottom = true;
	};
}

function formatSize(bytes: number): string {
	return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
}

/** Blob.text() with a FileReader fallback for engines (and jsdom) without it. */
function readFileText(file: File): Promise<string> {
	if (typeof file.text === "function") {
		return file.text();
	}
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result ?? ""));
		reader.onerror = () => reject(reader.error ?? new Error("读取文件失败"));
		reader.readAsText(file);
	});
}

customElements.define("wiki-chat", ChatView);
