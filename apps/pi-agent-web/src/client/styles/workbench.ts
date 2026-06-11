import { css } from "lit";

export const workbenchStyles = css`
	.workbench {
		position: fixed;
		top: 12px;
		right: 12px;
		bottom: 12px;
		z-index: 6;
		display: grid;
		width: min(420px, calc(100vw - 244px));
		grid-template-rows: auto auto 1fr;
		border: 1px solid color-mix(in oklch, var(--text) 12%, transparent);
		border-radius: 18px;
		background: var(--panel);
		overflow: hidden;
		box-shadow:
			0 0 0 1px color-mix(in oklch, #000 36%, transparent),
			0 20px 60px color-mix(in oklch, #000 52%, transparent);
	}

	.shell.sidebar-collapsed .workbench {
		width: min(420px, calc(100vw - 24px));
	}

	.workbench .header {
		min-height: 58px;
		padding: 12px 14px 10px 16px;
		background: var(--panel);
		border-bottom-color: color-mix(in oklch, var(--text) 8%, transparent);
	}

	.workbench .header h2 {
		color: color-mix(in oklch, var(--text) 86%, transparent);
		font-size: 13px;
		font-weight: 540;
		letter-spacing: 0;
	}

	.workbench .header button {
		position: relative;
		width: 32px;
		height: 32px;
		border: 0;
		border-radius: 8px;
		background: transparent;
		color: transparent;
		font-size: 0;
		padding: 0;
	}

	.workbench .header button::before,
	.workbench .header button::after {
		position: absolute;
		top: 15px;
		left: 9px;
		width: 14px;
		height: 1.5px;
		border-radius: 999px;
		background: var(--muted-text);
		content: "";
	}

	.workbench .header button::before {
		transform: rotate(45deg);
	}

	.workbench .header button::after {
		transform: rotate(-45deg);
	}

	.workbench .header button:hover::before,
	.workbench .header button:hover::after {
		background: var(--text);
	}

	.tabs {
		display: flex;
		gap: 2px;
		overflow-x: auto;
		scrollbar-color: color-mix(in oklch, var(--text) 18%, transparent) transparent;
		scrollbar-width: thin;
		padding: 8px 10px 9px;
		border-bottom: 1px solid color-mix(in oklch, var(--text) 8%, transparent);
	}

	.tabs button {
		flex: 0 0 auto;
		height: 28px;
		padding: 0 9px;
		border-color: transparent;
		border-radius: 8px;
		background: transparent;
		color: var(--muted-text);
		font-size: 12px;
		font-weight: 500;
	}

	.tabs button.active {
		border-color: transparent;
		background: color-mix(in oklch, var(--text) 8%, transparent);
		color: var(--text);
		box-shadow: none;
	}

	.panel {
		display: grid;
		gap: 9px;
		padding: 14px 16px;
		border-bottom: 1px solid color-mix(in oklch, var(--text) 8%, transparent);
	}

	.panel h3 {
		color: color-mix(in oklch, var(--text) 82%, transparent);
		font-size: 12px;
		font-weight: 560;
		line-height: 16px;
	}

	.text-action {
		height: 24px;
		border: 0;
		border-radius: 7px;
		background: transparent;
		padding: 0 6px;
		color: var(--muted-text);
		font-size: 12px;
	}

	.text-action:hover {
		background: color-mix(in oklch, var(--text) 6%, transparent);
		color: var(--text);
	}

	.timeline-filters,
	.inline-actions,
	.type-filters {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}

	.timeline-filters button,
	.type-filters button {
		height: 27px;
		border-color: color-mix(in oklch, var(--text) 10%, transparent);
		border-radius: 999px;
		background: transparent;
		padding: 0 9px;
		color: var(--muted-text);
		font-size: 12px;
	}

	.timeline-filters button.active,
	.type-filters button.active {
		background: color-mix(in oklch, var(--brand) 11%, transparent);
		border-color: color-mix(in oklch, var(--brand) 30%, transparent);
		color: var(--text);
	}

	.activity-list,
	.diff-list,
	.package-list,
	.resource-list {
		display: grid;
		gap: 8px;
	}

	.resource-section {
		display: grid;
		gap: 6px;
	}

	.resource-summary-grid {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 8px;
	}

	.resource-summary {
		display: grid;
		box-sizing: border-box;
		min-height: 58px;
		align-content: center;
		gap: 2px;
		border: 1px solid color-mix(in oklch, var(--text) 8%, transparent);
		border-radius: 12px;
		background: color-mix(in oklch, var(--text) 3%, transparent);
		padding: 8px 10px;
	}

	.resource-summary strong {
		color: var(--text);
		font-size: 18px;
		font-weight: 560;
		line-height: 22px;
	}

	.resource-row {
		display: grid;
		gap: 4px;
		border: 1px solid color-mix(in oklch, var(--text) 8%, transparent);
		border-radius: 10px;
		background: color-mix(in oklch, var(--text) 3%, transparent);
		padding: 8px 9px;
	}

	.resource-meta {
		display: flex;
		flex-wrap: wrap;
		gap: 5px;
	}

	.activity-row {
		display: grid;
		grid-template-columns: 12px 1fr;
		gap: 8px;
		color: var(--muted-text);
		font-size: 12px;
	}

	.dot {
		width: 7px;
		height: 7px;
		margin-top: 6px;
		border-radius: 999px;
		background: var(--border-strong);
	}

	.dot.live {
		background: var(--brand);
	}

	.diff-body,
	.terminal-body {
		max-height: 360px;
		overflow: auto;
		scrollbar-color: color-mix(in oklch, var(--text) 18%, transparent) transparent;
		scrollbar-width: thin;
		border-radius: 12px;
		background: var(--surface-soft);
		padding: 8px;
		font: 11px/1.45 ui-monospace, SFMono-Regular, Menlo, monospace;
		white-space: pre;
	}

	code {
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		word-break: break-all;
	}

	.error {
		border: 1px solid color-mix(in oklch, var(--danger) 34%, var(--border));
		border-radius: 8px;
		background: color-mix(in oklch, var(--danger) 16%, var(--surface));
		padding: 8px;
		color: var(--danger);
	}

	.notice {
		display: grid;
		gap: 8px;
		border: 1px solid color-mix(in oklch, var(--brand) 30%, var(--border));
		border-radius: 8px;
		background: var(--brand-soft);
		padding: 8px;
		color: var(--text);
		font-size: 12px;
	}
`;
