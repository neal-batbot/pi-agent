import { html, LitElement, nothing, type TemplateResult } from "lit";
import { property, state } from "lit/decorators.js";
import { unsafeHTML } from "lit/directives/unsafe-html.js";
import type { PlatformApi, ProposalChangeView, ProposalSummary } from "../api.js";
import { renderMarkdownHtml } from "../markdown.js";
import { relativeSessionTime } from "../session-presentation.js";

const KIND_LABELS: Record<ProposalChangeView["kind"], string> = {
	create: "新增",
	update: "更新",
	delete: "删除",
};

/**
 * The review console: pending proposals on the left, one proposal's pages on
 * the right, and exactly two verbs — publish or reject. Approval is what
 * turns an Agent draft into a page of the Published Wiki; nothing else does.
 */
export class ReviewWorkspace extends LitElement {
	@property({ attribute: false }) api?: PlatformApi;
	/** Called after a decision so the shell can refresh the pending-count badge. */
	@property({ attribute: false }) onDecided?: () => void;

	@state() private proposals: ProposalSummary[] = [];
	@state() private selected?: { proposal: ProposalSummary; changes: ProposalChangeView[] };
	@state() private rejectComment = "";
	@state() private working = false;
	@state() private notice?: string;
	@state() private error?: string;

	protected override createRenderRoot(): HTMLElement | DocumentFragment {
		return this;
	}

	override connectedCallback(): void {
		super.connectedCallback();
		void this.refresh();
	}

	override render(): TemplateResult {
		return html`
			<aside class="review-list" aria-label="待评审提案">
				<header class="review-list-header"><div><span class="eyebrow">治理</span><h1>待评审</h1></div></header>
				<div class="review-items">
					${
						this.proposals.length === 0
							? html`<p class="review-empty">队列是空的。Agent 下次沉淀知识时，提案会出现在这里等你把关。</p>`
							: this.proposals.map(
									(proposal) => html`
									<button type="button" class="review-item" aria-current=${this.selected?.proposal.id === proposal.id ? "true" : nothing} @click=${() => this.open(proposal.id)}>
										<span class="review-item-title">${proposal.title}</span>
										<small>${proposal.pageCount} 页 · ${relativeSessionTime(proposal.createdAt)}</small>
									</button>
								`,
								)
					}
				</div>
			</aside>
			<main class="review-detail">
				${this.error ? html`<div class="banner error"><h4>评审操作失败</h4><p>${this.error}</p></div>` : nothing}
				${this.notice ? html`<div class="review-notice">${this.notice}</div>` : nothing}
				${this.selected ? this.renderDetail(this.selected) : html`<p class="empty">从左侧选择一个提案开始评审。</p>`}
			</main>
		`;
	}

	private renderDetail(detail: { proposal: ProposalSummary; changes: ProposalChangeView[] }): TemplateResult {
		return html`
			<header class="review-detail-header">
				<div>
					<span class="eyebrow">${detail.proposal.rationale}</span>
					<h1>${detail.proposal.title}</h1>
				</div>
				<div class="review-actions">
					<input
						class="review-reject-comment"
						placeholder="驳回原因（可选）"
						aria-label="驳回原因"
						.value=${this.rejectComment}
						@input=${(event: Event) => {
							this.rejectComment = (event.target as HTMLInputElement).value;
						}}
					/>
					<button type="button" class="danger-action" ?disabled=${this.working} @click=${() => this.reject(detail.proposal.id)}>驳回</button>
					<button type="button" class="primary" ?disabled=${this.working} @click=${() => this.approve(detail.proposal.id)}>批准并发布</button>
				</div>
			</header>
			<div class="review-changes">
				${detail.changes.map(
					(change) => html`
						<article class="review-change">
							<header class="review-change-header">
								<span class="review-kind ${change.kind}">${KIND_LABELS[change.kind]}</span>
								<code>${change.pageId}</code>
							</header>
							${
								change.draft
									? html`<div class="review-change-body">${unsafeHTML(renderMarkdownHtml(change.draft.body))}</div>`
									: html`<p class="review-delete-note">这一页将从知识库中删除。</p>`
							}
							${
								change.previousBody !== null && change.kind !== "create"
									? html`
										<details class="review-previous">
											<summary>当前已发布的版本</summary>
											<pre>${change.previousBody}</pre>
										</details>
									`
									: nothing
							}
							${change.draft ? html`<div class="review-sources">来源：${change.draft.sources.join("、") || "（未列出）"}</div>` : nothing}
						</article>
					`,
				)}
			</div>
		`;
	}

	private async refresh(): Promise<void> {
		try {
			this.proposals = (await this.api?.listProposals())?.proposals ?? [];
		} catch (error) {
			this.error = error instanceof Error ? error.message : String(error);
		}
	}

	private async open(proposalId: string): Promise<void> {
		this.error = undefined;
		this.notice = undefined;
		try {
			this.selected = await this.api?.getProposal(proposalId);
			this.rejectComment = "";
		} catch (error) {
			this.error = error instanceof Error ? error.message : String(error);
		}
	}

	private async approve(proposalId: string): Promise<void> {
		await this.decide(proposalId, async () => {
			const result = await this.api?.approveProposal(proposalId);
			this.notice = `已发布 ${result?.committedPageIds.length ?? 0} 页到知识库。`;
		});
	}

	private async reject(proposalId: string): Promise<void> {
		await this.decide(proposalId, async () => {
			await this.api?.rejectProposal(proposalId, this.rejectComment.trim());
			this.notice = "提案已驳回，知识库未改动。";
		});
	}

	private async decide(_proposalId: string, action: () => Promise<void>): Promise<void> {
		this.working = true;
		this.error = undefined;
		try {
			await action();
			this.selected = undefined;
			await this.refresh();
			this.onDecided?.();
		} catch (error) {
			this.error = error instanceof Error ? error.message : String(error);
		} finally {
			this.working = false;
		}
	}
}

customElements.define("wiki-review", ReviewWorkspace);
