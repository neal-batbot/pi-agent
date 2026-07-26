import { html, LitElement, nothing, type TemplateResult } from "lit";
import { property, state } from "lit/decorators.js";
import type { HealthView, PlatformApi, SettingsView as SettingsData } from "../api.js";

type SettingsSection = "general" | "usage" | "account" | "platform";

const SECTION_GROUPS: readonly { label: string; items: readonly { id: SettingsSection; label: string }[] }[] = [
	{
		label: "个人",
		items: [
			{ id: "general", label: "通用" },
			{ id: "usage", label: "用量与配额" },
			{ id: "account", label: "账户" },
		],
	},
	{
		label: "平台",
		items: [{ id: "platform", label: "平台状态" }],
	},
];

/**
 * Settings: a category rail on the left, one section of grouped rows on the
 * right. Every row is a real control or a real fact — the platform has one
 * user-facing decision today (the answering model), so the rest of the page
 * shows the quotas and platform state that decision lives inside.
 */
export class SettingsWorkspace extends LitElement {
	@property({ attribute: false }) api?: PlatformApi;
	@property({ attribute: false }) health?: HealthView;
	@property({ attribute: false }) onBack?: () => void;

	@state() private section: SettingsSection = "general";
	@state() private settings?: SettingsData;
	@state() private saving = false;
	@state() private savedModelId?: string;
	@state() private error?: string;

	protected override createRenderRoot(): HTMLElement | DocumentFragment {
		return this;
	}

	override connectedCallback(): void {
		super.connectedCallback();
		void this.load();
	}

	override render(): TemplateResult {
		return html`
			<main class="settings-panel">
				<nav class="settings-nav" aria-label="设置分类">
					<button type="button" class="settings-back" @click=${() => this.onBack?.()}>
						<span aria-hidden="true">←</span>返回工作台
					</button>
					${SECTION_GROUPS.map(
						(group) => html`
							<div class="settings-group-label">${group.label}</div>
							${group.items.map(
								(item) => html`
									<button
										type="button"
										class="settings-nav-item"
										aria-current=${this.section === item.id ? "page" : nothing}
										@click=${() => {
											this.section = item.id;
										}}
									>
										${item.label}
									</button>
								`,
							)}
						`,
					)}
				</nav>
				<div class="settings-content">
					<h1>${sectionTitle(this.section)}</h1>
					${this.error ? html`<div class="banner error"><h4>设置不可用</h4><p>${this.error}</p></div>` : nothing}
					${this.renderSection()}
				</div>
			</main>
		`;
	}

	private renderSection(): TemplateResult {
		if (this.section === "platform") {
			return this.renderPlatform();
		}
		if (!this.settings) {
			return html`<p class="empty">正在加载设置…</p>`;
		}
		if (this.section === "usage") {
			return this.renderUsage(this.settings);
		}
		if (this.section === "account") {
			return this.renderAccount(this.settings);
		}
		return this.renderGeneral(this.settings);
	}

	private renderGeneral(settings: SettingsData): TemplateResult {
		return html`
			<div class="setting-card">
				<div class="setting-row">
					<div class="setting-text">
						<span class="setting-title">回答模型</span>
						<span class="setting-desc">
							从下一个问题开始生效。模型由平台托管，密钥不会离开服务器。
							${this.savedModelId ? html`<span class="setting-saved">已保存</span>` : nothing}
						</span>
					</div>
					<select
						class="setting-select"
						aria-label="回答模型"
						.value=${settings.models.selected}
						?disabled=${this.saving}
						@change=${(event: Event) => this.select((event.target as HTMLSelectElement).value)}
					>
						${settings.models.available.map(
							(model) => html`
								<option value=${model.id} ?selected=${model.id === settings.models.selected}>
									${model.label}${model.id === settings.models.defaultId ? "（默认）" : ""}
								</option>
							`,
						)}
					</select>
				</div>
				<div class="setting-row">
					<div class="setting-text">
						<span class="setting-title">当前模型</span>
						<span class="setting-desc">发送给模型提供方的实际标识。</span>
					</div>
					<code class="setting-fact">${settings.models.selected}</code>
				</div>
			</div>
		`;
	}

	private renderUsage(settings: SettingsData): TemplateResult {
		const tokens = meter(settings.usageToday.tokens, settings.quota.dailyTokenLimit);
		const cost = meter(settings.usageToday.costUsd, settings.quota.dailyCostLimitUsd);
		return html`
			<div class="settings-section-label">今日用量（按 UTC 日重置）</div>
			<div class="setting-card">
				<div class="setting-row meter-row">
					<div class="setting-text">
						<span class="setting-title">Token</span>
						<span class="setting-desc">达到上限后当天无法继续提问。</span>
						<div class="usage-track"><div class="usage-fill ${tokens.tone}" style="width: ${tokens.percent}%"></div></div>
					</div>
					<span class="setting-fact">${formatCount(settings.usageToday.tokens)} / ${formatCount(settings.quota.dailyTokenLimit)}</span>
				</div>
				<div class="setting-row meter-row">
					<div class="setting-text">
						<span class="setting-title">费用</span>
						<span class="setting-desc">按模型提供方计价累计。</span>
						<div class="usage-track"><div class="usage-fill ${cost.tone}" style="width: ${cost.percent}%"></div></div>
					</div>
					<span class="setting-fact">$${settings.usageToday.costUsd.toFixed(2)} / $${settings.quota.dailyCostLimitUsd.toFixed(2)}</span>
				</div>
			</div>
			<div class="settings-section-label">限制</div>
			<div class="setting-card">
				<div class="setting-row">
					<div class="setting-text">
						<span class="setting-title">并发回答</span>
						<span class="setting-desc">同时进行的回答轮数上限。</span>
					</div>
					<span class="setting-fact">${settings.quota.concurrentTurnLimit} 轮</span>
				</div>
			</div>
		`;
	}

	private renderAccount(settings: SettingsData): TemplateResult {
		return html`
			<div class="setting-card">
				<div class="setting-row">
					<div class="setting-text">
						<span class="setting-title">用户 ID</span>
						<span class="setting-desc">会话与用量都记在这个身份下。</span>
					</div>
					<code class="setting-fact">${settings.account.userId}</code>
				</div>
				<div class="setting-row">
					<div class="setting-text">
						<span class="setting-title">认证方式</span>
						<span class="setting-desc">${settings.account.authMode === "barbot" ? "由 Barbot 平台签发的登录凭证。" : "本机单用户模式，无需登录。"}</span>
					</div>
					<span class="setting-fact">${settings.account.authMode === "barbot" ? "Barbot 登录" : "本地单用户"}</span>
				</div>
			</div>
		`;
	}

	private renderPlatform(): TemplateResult {
		if (!this.health) {
			return html`<p class="empty">正在加载平台状态…</p>`;
		}
		return html`
			<div class="setting-card">
				<div class="setting-row">
					<div class="setting-text">
						<span class="setting-title">领域包</span>
						<span class="setting-desc">决定 Agent 的工具面和调查工作流。</span>
					</div>
					<code class="setting-fact">${this.health.domainPack.id}@${this.health.domainPack.version}</code>
				</div>
				<div class="setting-row">
					<div class="setting-text">
						<span class="setting-title">语料修订</span>
						<span class="setting-desc">所有回答都以这一版技术语料为证据。</span>
					</div>
					<code class="setting-fact">${this.health.corpusRevision.slice(0, 22)}…</code>
				</div>
				<div class="setting-row">
					<div class="setting-text">
						<span class="setting-title">知识库</span>
						<span class="setting-desc">已发布并可检索的 Wiki 小节数。</span>
					</div>
					<span class="setting-fact">${this.health.wiki.sections} 节</span>
				</div>
				<div class="setting-row">
					<div class="setting-text">
						<span class="setting-title">Agent 运行时</span>
						<span class="setting-desc">当前运行中的调查 / 平台容量。</span>
					</div>
					<span class="setting-fact">${this.health.runtime.runningAgents} / ${this.health.runtime.capacity}</span>
				</div>
			</div>
		`;
	}

	private async load(): Promise<void> {
		try {
			this.settings = await this.api?.getSettings();
		} catch (error) {
			this.error = error instanceof Error ? error.message : String(error);
		}
	}

	private async select(modelId: string): Promise<void> {
		if (!this.settings || this.settings.models.selected === modelId) {
			return;
		}
		this.error = undefined;
		this.saving = true;
		try {
			this.settings = await this.api?.saveSettings(modelId);
			this.savedModelId = modelId;
		} catch (error) {
			this.error = error instanceof Error ? error.message : String(error);
		} finally {
			this.saving = false;
		}
	}
}

function sectionTitle(section: SettingsSection): string {
	for (const group of SECTION_GROUPS) {
		const found = group.items.find((item) => item.id === section);
		if (found) {
			return found.label;
		}
	}
	return "设置";
}

function meter(used: number, limit: number): { percent: number; tone: string } {
	const percent = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
	return { percent, tone: percent >= 90 ? "hot" : percent >= 70 ? "warm" : "" };
}

function formatCount(value: number): string {
	return new Intl.NumberFormat("zh-CN").format(Math.round(value));
}

customElements.define("wiki-settings", SettingsWorkspace);
