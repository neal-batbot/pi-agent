import { icon } from "@mariozechner/mini-lit";
import { html, LitElement } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { ChevronRight } from "lucide";
import { i18n } from "../utils/i18n.js";

const THINKING_SUMMARY_MAX = 72;

function lastNonEmptyLineSummary(content: string, maxLen: number): string {
	const lines = content.trimEnd().split("\n");
	for (let i = lines.length - 1; i >= 0; i--) {
		const line = lines[i]!.trim();
		if (!line) continue;
		return line.length > maxLen ? `${line.slice(0, maxLen - 1)}…` : line;
	}
	return "";
}

@customElement("thinking-block")
export class ThinkingBlock extends LitElement {
	@property() content!: string;
	@property({ type: Boolean }) isStreaming = false;
	@state() private isExpanded = false;

	protected override createRenderRoot(): HTMLElement | DocumentFragment {
		return this;
	}

	override connectedCallback(): void {
		super.connectedCallback();
		this.style.display = "block";
	}

	private toggleExpanded() {
		this.isExpanded = !this.isExpanded;
	}

	override render() {
		const shimmerClasses = this.isStreaming
			? "animate-shimmer bg-gradient-to-r from-muted-foreground via-foreground to-muted-foreground bg-[length:200%_100%] bg-clip-text text-transparent"
			: "";

		const summary = lastNonEmptyLineSummary(this.content ?? "", THINKING_SUMMARY_MAX);

		return html`
			<div class="thinking-block">
				<div
					class="thinking-header cursor-pointer select-none flex flex-wrap items-baseline gap-x-2 gap-y-1 py-1 text-sm text-muted-foreground hover:text-foreground transition-colors min-w-0"
					@click=${this.toggleExpanded}
				>
					<span class="transition-transform inline-block shrink-0 ${this.isExpanded ? "rotate-90" : ""}"
						>${icon(ChevronRight, "sm")}</span
					>
					<span class="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-0.5">
						<span class="${shimmerClasses} shrink-0">${i18n("Thinking collapsed title")}</span>
						${
							summary
								? html`<span class="text-muted-foreground font-normal truncate min-w-0 max-w-full" title=${summary}
										>${summary}</span
									>`
								: ""
						}
					</span>
				</div>
				${this.isExpanded ? html`<markdown-block .content=${this.content} .isThinking=${true}></markdown-block>` : ""}
			</div>
		`;
	}
}
