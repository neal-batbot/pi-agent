import { css } from "lit";

export const emptyStateStyles = css`
	.empty {
		display: grid;
		width: min(768px, calc(100% - 40px));
		max-width: 768px;
		margin: clamp(210px, calc(50vh - 214px), 286px) auto 0;
		gap: 24px;
		padding: 0;
		color: var(--muted-text);
		text-align: center;
	}

	.empty-mark {
		display: grid;
		width: 68px;
		height: 68px;
		place-self: center;
		place-items: center;
		color: var(--text);
		font-size: 48px;
		font-weight: 650;
		line-height: 1;
	}

	.empty h2 {
		color: var(--text);
		font-size: 36px;
		font-weight: 600;
		line-height: 40px;
	}

	.empty-description {
		display: none;
	}

	.composer-preview-shell {
		display: grid;
		height: 120px;
		margin-top: 8px;
		grid-template-rows: 76px 36px;
		gap: 8px;
	}

	.composer-preview {
		display: grid;
		box-sizing: border-box;
		grid-template-columns: 40px minmax(0, 1fr) 40px;
		align-items: center;
		gap: 8px;
		height: 76px;
		margin: 0;
		border: 2px solid color-mix(in oklch, var(--brand) 46%, transparent);
		border-radius: 16px;
		background: var(--surface);
		padding: 16px;
		box-shadow:
			0 0 0 1px color-mix(in oklch, var(--brand) 10%, transparent),
			0 16px 36px color-mix(in oklch, #000 32%, transparent);
		text-align: left;
	}

	.composer-preview-footer {
		display: flex;
		align-items: center;
		justify-content: flex-start;
		height: 36px;
		padding: 0 8px;
		color: var(--muted-text);
		font-size: 14px;
	}

	.composer-preview-pill {
		display: inline-flex;
		align-items: center;
		justify-content: flex-start;
		box-sizing: border-box;
		height: 36px;
		border: 0;
		border-radius: 6px;
		background: transparent;
		padding: 0 8px;
		color: var(--text);
		line-height: 1;
		min-width: 168px;
	}

	.composer-preview button {
		position: relative;
		display: grid;
		width: 40px;
		height: 40px;
		place-items: center;
		transform: translateY(-2px);
		border: 0;
		border-radius: 999px;
		background: color-mix(in oklch, var(--text) 13%, transparent);
		padding: 0;
		color: var(--muted-text);
	}

	.composer-preview-add::before,
	.composer-preview-add::after {
		position: absolute;
		width: 14px;
		height: 1.5px;
		border-radius: 999px;
		background: currentColor;
		content: "";
	}

	.composer-preview-add::after {
		transform: rotate(90deg);
	}

	.composer-preview-send::before {
		width: 16px;
		height: 16px;
		border-top: 1.7px solid currentColor;
		border-right: 1.7px solid currentColor;
		content: "";
		transform: translate(-2px, 2px) rotate(45deg);
	}

	.composer-preview-send::after {
		position: absolute;
		width: 18px;
		height: 1.7px;
		border-radius: 999px;
		background: currentColor;
		content: "";
		transform: translateX(-1px);
	}

	.composer-placeholder {
		display: flex;
		height: 48px;
		align-items: center;
		transform: translateY(-4px);
		min-width: 0;
		color: var(--faint);
		font-size: 14px;
	}

	.overview-grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
		max-width: 900px;
		margin: 18px auto 0;
		gap: 10px;
		padding: 0 24px;
	}

	.empty-host {
		position: relative;
		min-height: 100%;
		overflow: auto;
		box-sizing: border-box;
	}

	.empty-host .overview-grid {
		position: absolute;
		top: 270px;
		left: 50%;
		width: auto;
		max-width: min(503px, calc(100% - 96px));
		margin: 0;
		padding: 0;
		grid-template-columns: repeat(3, 161px);
		transform: translateX(-50%);
	}

	.empty-host .overview-grid .overview-card:nth-child(n + 4) {
		display: none;
	}

	.overview-card {
		display: grid;
		gap: 7px;
		border: 1px solid var(--border);
		border-radius: 12px;
		background: var(--surface);
		padding: 10px;
	}

	.panel-card,
	.package-card {
		display: grid;
		gap: 7px;
		box-sizing: border-box;
		border: 1px solid color-mix(in oklch, var(--text) 8%, transparent);
		border-radius: 10px;
		background: color-mix(in oklch, var(--text) 3%, transparent);
		padding: 9px 10px;
		text-align: left;
	}

	.panel-card:hover,
	.package-card:hover {
		border-color: color-mix(in oklch, var(--text) 13%, transparent);
		background: color-mix(in oklch, var(--text) 4.5%, transparent);
	}

	.panel-card.active {
		border-color: color-mix(in oklch, var(--brand) 30%, transparent);
		background: color-mix(in oklch, var(--brand) 8%, transparent);
	}

	.panel-card > .item-row > button,
	.package-card > .inline-actions button,
	.package-card > .package-row + .inline-actions button {
		height: 28px;
		border: 1px solid color-mix(in oklch, var(--text) 10%, transparent);
		border-radius: 8px;
		background: transparent;
		padding: 0 9px;
		color: var(--muted-text);
		font-size: 12px;
	}

	.panel-card > .item-row > button:hover,
	.package-card > .inline-actions button:hover,
	.package-card > .package-row + .inline-actions button:hover {
		background: color-mix(in oklch, var(--text) 7%, transparent);
		color: var(--text);
	}

	.empty-host .overview-card {
		box-sizing: border-box;
		width: 161px;
		height: 56px;
		min-height: 56px;
		gap: 3px;
		border-color: color-mix(in oklch, var(--text) 10%, transparent);
		border-radius: 12px;
		background: transparent;
		padding: 9px 10px;
		opacity: 0.78;
		overflow: hidden;
	}

	.empty-host .overview-card .inline-actions {
		display: none;
	}

	.empty-host .overview-card .chip {
		display: none;
	}

	.empty-host .overview-card .muted {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.overview-card.active {
		border-color: color-mix(in oklch, var(--brand) 35%, var(--border));
		background: color-mix(in oklch, var(--brand-soft) 50%, var(--surface));
	}
`;
