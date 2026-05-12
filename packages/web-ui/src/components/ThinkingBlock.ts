import { icon } from "@mariozechner/mini-lit";
import { html, LitElement, type PropertyValues } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { ChevronRight } from "lucide";
import { i18n } from "../utils/i18n.js";

const THINKING_SUMMARY_MAX = 72;

function formatThinkingElapsed(ms: number): string {
	const sec = Math.max(0, Math.floor(ms / 1000));
	const h = Math.floor(sec / 3600);
	const m = Math.floor((sec % 3600) / 60);
	const s = sec % 60;
	if (h > 0) return `${h}h ${m}m ${s}s`;
	if (m > 0) return `${m}m ${s}s`;
	return `${s}s`;
}

function lastNonEmptyLineSummary(content: string, maxLen: number): string {
	const lines = content.trimEnd().split("\n");
	for (let i = lines.length - 1; i >= 0; i--) {
		let line = lines[i]!.trim();
		if (!line) continue;
		if (line.startsWith("#")) continue;
		if (line === "_Started._") continue;
		if (line.startsWith("<details") || line.startsWith("</details") || line.startsWith("<summary")) continue;
		if (/^_Wall clock ·/u.test(line)) continue;
		if (line.startsWith("```")) continue;
		if (line.startsWith("**步骤明细")) continue;
		if (/^\|\s*\d+\s*\|/.test(line)) continue;
		if (/^\|?\s*:?-{3,}/.test(line)) continue;

		if (line.startsWith(">")) {
			line = line.replace(/^>\s*/, "").trim();
			if (!line) continue;
			return line.length > maxLen ? `${line.slice(0, maxLen - 1)}…` : line;
		}

		const tableRow = /^\|\s*(\d+)\s*\|\s*([^|]+)\|\s*([^|]+)\|\s*([^|]*)\|\s*$/.exec(line);
		if (tableRow) {
			const step = tableRow[2]!
				.replace(/\s+/g, " ")
				.trim()
				.replace(/^\*\*|\*\*$/g, "")
				.replace(/\\\*/g, "*");
			const typ = tableRow[3]!.replace(/`/g, "").trim();
			const tim = tableRow[4]!.trim();
			line = `${step} · ${typ} · ${tim}`;
			return line.length > maxLen ? `${line.slice(0, maxLen - 1)}…` : line;
		}

		const italicRun = /^_Running · (.+)_$/.exec(line);
		if (italicRun) {
			line = italicRun[1]!.replace(/\*\*/g, "").trim();
			return line.length > maxLen ? `${line.slice(0, maxLen - 1)}…` : line;
		}

		if (line.startsWith("_") && line.endsWith("_")) {
			line = line.slice(1, -1).trim();
			if (!line) continue;
			return line.length > maxLen ? `${line.slice(0, maxLen - 1)}…` : line;
		}

		const listBold = /^-\s*\*\*(.+?)\*\*\s*(.*)$/.exec(line);
		if (listBold) {
			const titlePart = listBold[1]!.replace(/\\\*/g, "*");
			const rest = listBold[2]!.trim();
			line = rest.length > 0 ? `${titlePart} · ${rest}` : titlePart;
		} else if (line.startsWith("- ")) {
			line = line.slice(2).trim();
		}

		return line.length > maxLen ? `${line.slice(0, maxLen - 1)}…` : line;
	}
	return "";
}

@customElement("thinking-block")
export class ThinkingBlock extends LitElement {
	@property() content!: string;
	@property({ type: Boolean }) isStreaming = false;
	@state() private isExpanded = false;
	@state() private _elapsedLabel = "";

	private _elapsedInterval?: number;
	private _streamStartedAt = 0;

	protected override createRenderRoot(): HTMLElement | DocumentFragment {
		return this;
	}

	override connectedCallback(): void {
		super.connectedCallback();
		this.style.display = "block";
	}

	override disconnectedCallback(): void {
		this.clearElapsedInterval();
		super.disconnectedCallback();
	}

	private clearElapsedInterval() {
		if (this._elapsedInterval !== undefined) {
			clearInterval(this._elapsedInterval);
			this._elapsedInterval = undefined;
		}
	}

	override updated(changedProperties: PropertyValues<this>): void {
		super.updated(changedProperties);

		if (changedProperties.has("isStreaming") && this.isStreaming) {
			this.isExpanded = true;
		}

		if (!changedProperties.has("isStreaming")) return;

		this.clearElapsedInterval();
		if (this.isStreaming) {
			this._streamStartedAt = Date.now();
			this._elapsedLabel = formatThinkingElapsed(0);
			this._elapsedInterval = window.setInterval(() => {
				this._elapsedLabel = formatThinkingElapsed(Date.now() - this._streamStartedAt);
				this.requestUpdate();
			}, 1000);
		} else if (this._streamStartedAt > 0) {
			this._elapsedLabel = formatThinkingElapsed(Date.now() - this._streamStartedAt);
		}
	}

	private toggleExpanded() {
		this.isExpanded = !this.isExpanded;
	}

	override render() {
		const shimmerClasses = this.isStreaming
			? "animate-shimmer bg-gradient-to-r from-muted-foreground via-foreground to-muted-foreground bg-[length:200%_100%] bg-clip-text text-transparent"
			: "";

		const summary = lastNonEmptyLineSummary(this.content ?? "", THINKING_SUMMARY_MAX);

		const statusLeading = this.isStreaming ? i18n("Thinking status streaming") : i18n("Thinking collapsed title");
		const headline =
			this._elapsedLabel.length > 0
				? `${statusLeading} · ${i18n("Thinking elapsed")} · ${this._elapsedLabel}`
				: statusLeading;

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
						<span class="${shimmerClasses} shrink-0 tabular-nums">${headline}</span>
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
