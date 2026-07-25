import type { EvidenceCitation } from "@wiki-platform/contracts";
import { describeLocator } from "@wiki-platform/contracts";
import { html, LitElement, type TemplateResult } from "lit";
import { property, state } from "lit/decorators.js";
import type { PlatformApi } from "../api.js";

interface ExpandedExcerpt {
	readonly text: string;
	readonly startLine: number;
	readonly endLine: number;
	readonly matchesStoredHash: boolean;
}

/**
 * The evidence behind an answer, as a collapsible right-hand column.
 *
 * A sibling column rather than an overlay or a modal: a citation has to be
 * readable *next to* the claim it supports, because the judgement the user is
 * making is whether the excerpt actually says what the answer says it says.
 * Collapsing gives the transcript its full width back without hiding that the
 * evidence exists.
 */
export class EvidencePanel extends LitElement {
	@property({ attribute: false }) citations: readonly EvidenceCitation[] = [];
	@property({ attribute: false }) api?: PlatformApi;
	@property({ type: Boolean, reflect: true }) collapsed = false;

	@state() private expanded = new Map<string, ExpandedExcerpt>();
	@state() private loading = new Set<string>();
	@state() private failed = new Map<string, string>();

	protected override createRenderRoot(): HTMLElement | DocumentFragment {
		return this;
	}

	override render(): TemplateResult {
		if (this.collapsed) {
			return html`
				<header>
					<button type="button" title="展开证据面板" aria-label="展开证据面板" @click=${() => this.toggle()}>›</button>
				</header>
			`;
		}

		return html`
			<header>
				<h3>证据 ${this.citations.length > 0 ? html`<span class="source-type">${this.citations.length}</span>` : ""}</h3>
				<button type="button" title="收起证据面板" aria-label="收起证据面板" @click=${() => this.toggle()}>‹</button>
			</header>
			${this.citations.length === 0 ? html`<p class="empty">这一轮还没有引用任何证据。</p>` : this.citations.map((citation) => this.renderCitation(citation))}
		`;
	}

	private toggle(): void {
		this.collapsed = !this.collapsed;
	}

	private renderCitation(citation: EvidenceCitation): TemplateResult {
		const expansion = this.expanded.get(citation.citationId);
		const error = this.failed.get(citation.citationId);

		return html`
			<article class="citation">
				<div>
					<span class="source-type">${citation.sourceType}</span>
					<span class="source-type">${citation.sourceRevision}</span>
					<span class="source-type">${citation.targetContext.attributes.family ?? citation.targetContext.targetId}</span>
				</div>
				<p class="path">${citation.relativePath} · ${describeLocator(citation.locator)}</p>
				<pre>${expansion?.text ?? citation.boundedExcerpt}${citation.excerptTruncated && !expansion ? " …" : ""}</pre>
				${
					expansion && !expansion.matchesStoredHash
						? html`<p class="stale">
							这个文件在本次回答之后发生了变化，下面显示的是文件当前的内容，不是回答依据的版本。
						</p>`
						: ""
				}
				${error ? html`<p class="stale">${error}</p>` : ""}
				<button
					type="button"
					?disabled=${this.loading.has(citation.citationId)}
					@click=${() => (expansion ? this.collapse(citation) : this.expand(citation))}
				>
					${this.loading.has(citation.citationId) ? "读取中…" : expansion ? "收起原文" : "展开原文"}
				</button>
			</article>
		`;
	}

	private collapse(citation: EvidenceCitation): void {
		const next = new Map(this.expanded);
		next.delete(citation.citationId);
		this.expanded = next;
	}

	/**
	 * Re-reads the source rather than showing a longer stored excerpt.
	 *
	 * That is what surfaces a source that changed after the answer was given: the
	 * server compares the hash it just read against the one recorded on the
	 * citation, and a mismatch is shown plainly instead of being smoothed over.
	 */
	private async expand(citation: EvidenceCitation): Promise<void> {
		if (!this.api) {
			return;
		}
		this.loading = new Set([...this.loading, citation.citationId]);
		try {
			const result = await this.api.citationExcerpt(citation.citationId);
			this.expanded = new Map(this.expanded).set(citation.citationId, {
				text: result.excerpt.text,
				startLine: result.excerpt.start_line,
				endLine: result.excerpt.end_line,
				matchesStoredHash: result.excerpt.matchesStoredHash,
			});
			const cleared = new Map(this.failed);
			cleared.delete(citation.citationId);
			this.failed = cleared;
		} catch (error) {
			this.failed = new Map(this.failed).set(
				citation.citationId,
				error instanceof Error ? error.message : String(error),
			);
		} finally {
			const next = new Set(this.loading);
			next.delete(citation.citationId);
			this.loading = next;
		}
	}
}

customElements.define("wiki-evidence-panel", EvidencePanel);
