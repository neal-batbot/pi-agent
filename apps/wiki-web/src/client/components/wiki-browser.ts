import { html, LitElement, type TemplateResult } from "lit";
import { property, state } from "lit/decorators.js";
import { unsafeHTML } from "lit/directives/unsafe-html.js";
import type { PlatformApi, WikiPageView, WikiSearchHit } from "../api.js";
import { renderMarkdownHtml } from "../markdown.js";

/**
 * Read-only browsing of the Published Wiki.
 *
 * Read-only is the product decision, not a missing feature: the Wiki changes only
 * through a reviewed proposal, so there is deliberately no edit affordance here to
 * suggest otherwise. Each page shows the sources it was compiled from and the
 * corpus revision it was last verified against, because a Wiki page is a summary
 * of evidence and the user needs to see how old that summary is.
 */
export class WikiBrowser extends LitElement {
	@property({ attribute: false }) api?: PlatformApi;

	@state() private pageIds: string[] = [];
	@state() private query = "";
	@state() private hits: WikiSearchHit[] = [];
	@state() private page?: WikiPageView;
	@state() private error?: string;
	@state() private navigatorOpen = false;

	protected override createRenderRoot(): HTMLElement | DocumentFragment {
		return this;
	}

	override connectedCallback(): void {
		super.connectedCallback();
		void this.loadIndex();
	}

	override render(): TemplateResult {
		return html`
			<aside class="pages" ?data-open=${this.navigatorOpen} aria-label="知识库页面">
				<header class="wiki-navigator-header"><div><span class="eyebrow">已发布知识</span><h1>知识库</h1></div><button type="button" class="wiki-nav-close" @click=${() => {
					this.navigatorOpen = false;
				}}>关闭</button></header>
				<div class="wiki-search"><input type="search" placeholder="搜索 Wiki" aria-label="搜索 Wiki" .value=${this.query} @input=${(event: Event) => this.search((event.target as HTMLInputElement).value)} /></div>
				<div class="wiki-page-list">${this.query.trim().length > 0 ? this.renderHits() : this.renderIndex()}</div>
			</aside>
			<main class="page"><header class="wiki-page-header"><div><span class="eyebrow">参考资料</span><h1>${this.page?.frontmatter.title ?? "选择一页开始阅读"}</h1></div><button type="button" class="wiki-nav-open" @click=${() => {
				this.navigatorOpen = true;
			}}>页面</button></header>${this.renderPage()}</main>
		`;
	}

	private renderIndex(): TemplateResult {
		return html`
			<ul>
				${this.pageIds.map(
					(pageId) => html`
						<li>
							<button type="button" @click=${() => this.open(pageId)}>${pageId}</button>
						</li>
					`,
				)}
			</ul>
		`;
	}

	private renderHits(): TemplateResult {
		if (this.hits.length === 0) {
			return html`<p class="empty">没有匹配的页面。</p>`;
		}
		return html`
			<div>
				${this.hits.map(
					(hit) => html`
						<div class="hit" role="button" tabindex="0" @click=${() => this.open(hit.pageId)} @keydown=${(event: KeyboardEvent) => event.key === "Enter" && this.open(hit.pageId)}>
							<div>${hit.title}</div>
							<div class="heading">${hit.headingPath}</div>
							<div class="snippet">${hit.snippet}</div>
						</div>
					`,
				)}
			</div>
		`;
	}

	private renderPage(): TemplateResult {
		if (this.error) {
			return html`<div class="banner error"><h4>无法打开页面</h4><p>${this.error}</p></div>`;
		}
		if (!this.page) {
			return html`<p class="empty">从左侧选择一个页面。</p>`;
		}
		return html`
			<article>
				<h2>${this.page.frontmatter.title}</h2>
				<div class="page-body">${unsafeHTML(renderMarkdownHtml(this.page.body))}</div>
				<div class="sources">
					<div>来源：${this.page.frontmatter.sources.join("、") || "（未列出）"}</div>
					<div>依据语料修订：${this.page.frontmatter.corpusRevision}</div>
					<div>最后更新：${this.page.frontmatter.updatedAt}</div>
				</div>
			</article>
		`;
	}

	private async loadIndex(): Promise<void> {
		try {
			const index = await this.api?.wikiIndex();
			this.pageIds = index?.pageIds ?? [];
		} catch (error) {
			this.error = error instanceof Error ? error.message : String(error);
		}
	}

	private async search(query: string): Promise<void> {
		this.query = query;
		if (query.trim().length === 0) {
			this.hits = [];
			return;
		}
		try {
			this.hits = (await this.api?.wikiSearch(query))?.hits ?? [];
		} catch {
			this.hits = [];
		}
	}

	private async open(pageId: string): Promise<void> {
		this.navigatorOpen = false;
		this.error = undefined;
		try {
			this.page = (await this.api?.wikiPage(pageId))?.page;
		} catch (error) {
			this.page = undefined;
			this.error = error instanceof Error ? error.message : String(error);
		}
	}
}

customElements.define("wiki-browser", WikiBrowser);
