import { css } from "lit";

/**
 * A warm-black engineering bench: neutral enough for long technical reading,
 * with instrument green reserved for active and confirmed states.
 *
 * Components render into the light DOM so find-in-page and the shared responsive
 * shell work across the transcript and knowledge browser.
 */
export const themeStyles = css`
	:root,
	wiki-app {
		color-scheme: dark;
		--bg: oklch(0.165 0.009 72);
		--bg-raised: oklch(0.202 0.01 72);
		--bg-inset: oklch(0.128 0.008 72);
		--bg-active: oklch(0.235 0.015 118);
		--border: oklch(0.3 0.012 72 / 0.72);
		--border-strong: oklch(0.39 0.018 72 / 0.84);
		--text: oklch(0.9 0.018 82);
		--text-dim: oklch(0.72 0.018 78);
		--text-faint: oklch(0.57 0.016 75);
		--brand: oklch(0.73 0.1 152);
		--brand-dim: oklch(0.34 0.055 152);
		--warn: oklch(0.78 0.12 82);
		--danger: oklch(0.68 0.16 27);
		--ok: oklch(0.73 0.1 152);
		--radius: 9px;
		--radius-panel: 12px;
		--panel-gap: 6px;
		--shadow-panel: 0 0 0 1px oklch(1 0 0 / 0.02) inset, 0 4px 14px oklch(0.05 0.005 72 / 0.26);
		--shadow-panel-strong: 0 0 0 1px oklch(1 0 0 / 0.03) inset, 0 10px 26px oklch(0.05 0.005 72 / 0.36);
		--font: "Avenir Next", Avenir, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
		--mono: "SFMono-Regular", "SF Mono", Menlo, Consolas, monospace;
	}

	* {
		box-sizing: border-box;
	}

	html,
	body {
		height: 100%;
		max-width: 100%;
		overflow: hidden;
	}

	body {
		margin: 0;
		background: var(--bg);
		color: var(--text);
		font: 14px/1.62 var(--font);
		text-rendering: optimizeLegibility;
	}

	button,
	textarea,
	input {
		font: inherit;
	}

	button {
		min-height: 34px;
		padding: 5px 11px;
		color: var(--text-dim);
		background: transparent;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		cursor: pointer;
	}

	button:hover:not(:disabled) {
		color: var(--text);
		border-color: var(--border-strong);
		background: var(--bg-raised);
	}

	button:active:not(:disabled) {
		transform: translateY(1px);
	}

	button:focus-visible,
	textarea:focus-visible,
	input:focus-visible,
	summary:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: 2px;
	}

	button:disabled {
		opacity: 0.42;
		cursor: not-allowed;
	}

	button.primary {
		color: oklch(0.96 0.018 145);
		background: var(--brand-dim);
		border-color: oklch(0.45 0.075 152);
	}

	button.primary:hover:not(:disabled) {
		color: oklch(0.97 0.018 145);
		background: color-mix(in oklch, var(--brand-dim) 84%, var(--brand));
		border-color: oklch(0.52 0.085 152);
	}

	code,
	pre {
		font-family: var(--mono);
		font-size: 0.88em;
		font-variant-ligatures: none;
	}

	@media (prefers-reduced-motion: reduce) {
		*,
		*::before,
		*::after {
			animation-duration: 0.01ms !important;
			animation-iteration-count: 1 !important;
			scroll-behavior: auto !important;
			transition-duration: 0.01ms !important;
		}
	}
`;

export const shellStyles = css`
	wiki-app {
		display: grid;
		grid-template-rows: auto auto minmax(0, 1fr);
		width: 100%;
		height: 100dvh;
		overflow: hidden;
		background: var(--bg);
	}

	.app-notice {
		grid-row: 2;
		margin: 8px clamp(14px, 2vw, 24px) 0;
	}

	.workspace {
		grid-row: 3;
		display: grid;
		grid-template-columns: 236px minmax(0, 1fr);
		min-width: 0;
		min-height: 0;
	}

	.empty {
		align-self: center;
		justify-self: center;
		max-width: 44ch;
		padding: 32px;
		color: var(--text-faint);
		text-align: center;
	}

`;

export const workbenchStyles = css`
	wiki-app {
		grid-template-rows: auto auto minmax(0, 1fr);
		background: oklch(0.13 0.008 72);
	}

	.app-topbar {
		display: flex;
		gap: 10px;
		align-items: center;
		min-height: 46px;
		padding: 6px 12px 0;
	}

	.topbar-toggle {
		display: grid;
		place-items: center;
		width: 30px;
		min-height: 30px;
		padding: 0;
		color: var(--text-faint);
		font-size: 13px;
		border-color: transparent;
	}

	.topbar-toggle[aria-pressed="true"] {
		color: var(--brand);
		background: var(--bg-active);
		border-color: var(--brand-dim);
	}

	.top-brand {
		display: flex;
		gap: 8px;
		align-items: center;
		color: var(--text);
		font-size: 11px;
		font-weight: 700;
		letter-spacing: 0.11em;
		white-space: nowrap;
	}

	.top-crumb {
		color: var(--text-faint);
	}

	.top-context {
		overflow: hidden;
		color: var(--text-dim);
		font-size: 12px;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.top-spacer {
		flex: 1;
	}

	.compact-topbar {
		display: none;
	}

	.app-notice {
		position: fixed;
		z-index: 8;
		top: 12px;
		right: 12px;
		max-width: min(440px, calc(100vw - 24px));
		margin: 0;
	}

	.workspace {
		grid-row: 3;
		grid-template-columns: 176px var(--navigator-width, 320px) minmax(0, 1fr);
		gap: var(--panel-gap);
		padding: var(--panel-gap);
		overflow: hidden;
	}

	.app-rail,
	.navigator,
	.main-panel {
		animation: panel-in 200ms cubic-bezier(0.16, 1, 0.3, 1);
	}

	@keyframes panel-in {
		from {
			opacity: 0;
			transform: translateX(-6px);
		}

		to {
			opacity: 1;
			transform: translateX(0);
		}
	}

	.app-rail {
		display: flex;
		flex-direction: column;
		min-width: 0;
		padding: 10px 10px 12px;
		background: oklch(0.155 0.009 72);
		border: 1px solid var(--border);
		border-radius: var(--radius-panel);
		box-shadow: var(--shadow-panel);
	}

	.rail-new {
		display: flex;
		gap: 7px;
		align-items: center;
		justify-content: center;
		width: 100%;
		min-height: 36px;
	}

	.rail-mark {
		display: grid;
		place-items: center;
		width: 22px;
		height: 22px;
		color: oklch(0.18 0.02 144);
		background: color-mix(in oklch, var(--brand) 84%, white);
		font-family: var(--mono);
		font-size: 12px;
		letter-spacing: 0;
	}

	.rail-nav {
		display: flex;
		flex-direction: column;
		gap: 3px;
		margin-top: 16px;
	}

	.rail-nav button {
		display: flex;
		gap: 9px;
		align-items: center;
		width: 100%;
		padding: 8px 9px;
		text-align: left;
		border-color: transparent;
	}

	.rail-nav button[aria-current="page"] {
		color: var(--brand);
		background: var(--bg-active);
		border-color: color-mix(in oklch, var(--brand-dim) 84%, var(--border));
		box-shadow: 0 1px 0 oklch(1 0 0 / 0.025) inset;
	}

	.rail-settings {
		display: flex;
		gap: 9px;
		align-items: center;
		width: 100%;
		margin-top: auto;
		padding: 8px 9px;
		text-align: left;
		border-color: transparent;
	}

	.rail-settings[aria-current="page"] {
		color: var(--brand);
		background: var(--bg-active);
		border-color: color-mix(in oklch, var(--brand-dim) 84%, var(--border));
	}

	.rail-status {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: 3px 7px;
		align-items: center;
		margin-top: 8px;
		padding: 10px 7px 2px;
		color: var(--text-faint);
		font-size: 10px;
		border-top: 1px solid color-mix(in oklch, var(--border) 72%, transparent);
	}

	.rail-status small {
		grid-column: 2;
		font-family: var(--mono);
		font-size: 9px;
	}

	.status-dot {
		width: 6px;
		height: 6px;
		background: var(--ok);
		border-radius: 999px;
	}

	.navigator {
		position: relative;
		display: flex;
		flex-direction: column;
		min-width: 0;
		min-height: 0;
		background: oklch(0.18 0.009 72);
		border: 1px solid var(--border);
		border-radius: var(--radius-panel);
		box-shadow: var(--shadow-panel);
		overflow: hidden;
	}

	.panel-sash {
		position: absolute;
		z-index: 3;
		top: 0;
		right: 0;
		bottom: 0;
		width: 8px;
		cursor: col-resize;
		touch-action: none;
	}

	.panel-sash::after {
		content: "";
		position: absolute;
		top: 0;
		right: 0;
		bottom: 0;
		width: 2px;
		background: transparent;
		transition: background 120ms ease-out;
	}

	.panel-sash:hover::after,
	wiki-app[data-resizing] .panel-sash::after {
		background: color-mix(in oklch, var(--brand) 55%, var(--border));
	}

	wiki-app[data-resizing] {
		cursor: col-resize;
		user-select: none;
	}

	wiki-app[data-resizing] .app-rail,
	wiki-app[data-resizing] .navigator,
	wiki-app[data-resizing] .main-panel {
		animation: none;
	}

	.navigator-header,
	.main-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		min-height: 56px;
		padding: 10px 16px 9px;
		border-bottom: 1px solid color-mix(in oklch, var(--border) 76%, transparent);
	}

	.eyebrow {
		display: block;
		margin-bottom: 3px;
		color: var(--text-faint);
		font-size: 10px;
		font-weight: 700;
		letter-spacing: 0.1em;
		text-transform: uppercase;
	}

	.navigator h1,
	.main-header h1,
	.empty h1 {
		margin: 0;
		color: var(--text);
		font-size: 17px;
		font-weight: 650;
		letter-spacing: -0.015em;
	}

	.session-title {
		cursor: text;
		border-radius: 6px;
	}

	.session-title:hover {
		background: color-mix(in oklch, var(--bg-raised) 70%, transparent);
		box-shadow: 0 0 0 5px color-mix(in oklch, var(--bg-raised) 70%, transparent);
	}

	.session-title-input {
		min-width: 260px;
		padding: 2px 6px;
		color: var(--text);
		font-size: 17px;
		font-weight: 650;
		letter-spacing: -0.015em;
		background: var(--bg-inset);
		border: 1px solid var(--border-strong);
		border-radius: 6px;
	}

	.navigator-close,
	.mobile-only {
		display: none;
	}

	.navigator-actions {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 8px;
		padding: 10px 12px 12px;
		border-bottom: 1px solid color-mix(in oklch, var(--border) 76%, transparent);
	}

	.navigator-actions .nav-new {
		display: none;
	}

	.navigator-actions input {
		min-width: 0;
		padding: 8px 10px;
		color: var(--text);
		background: var(--bg-inset);
		border: 1px solid var(--border);
		border-radius: 8px;
	}

	.session-list {
		flex: 1;
		min-height: 0;
		padding: 8px 9px 12px;
		overflow-y: auto;
	}

	.session-group + .session-group {
		margin-top: 18px;
	}

	.session-group h2 {
		margin: 0 0 5px;
		padding: 0 7px;
		color: var(--text-faint);
		font-size: 10px;
		font-weight: 700;
		letter-spacing: 0.1em;
		text-transform: uppercase;
	}

	.session-group ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.session-group button {
		display: flex;
		gap: 8px;
		align-items: center;
		justify-content: space-between;
		width: 100%;
		min-height: 44px;
		padding: 8px 9px;
		color: var(--text-dim);
		text-align: left;
		border-color: transparent;
	}

	.session-group button > span {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.session-group button small {
		color: var(--text-faint);
		font-size: 10px;
		white-space: nowrap;
	}

	.session-group button[aria-current="true"] {
		color: var(--text);
		background: var(--bg-active);
		border-color: color-mix(in oklch, var(--brand-dim) 78%, var(--border));
		box-shadow: 0 1px 0 oklch(1 0 0 / 0.025) inset;
	}

	.session-row {
		position: relative;
	}

	.session-group .session-delete {
		position: absolute;
		top: 50%;
		right: 5px;
		display: grid;
		place-items: center;
		width: 26px;
		min-height: 26px;
		padding: 0;
		color: var(--text-faint);
		font-size: 11px;
		border-color: transparent;
		border-radius: 6px;
		opacity: 0;
		transform: translateY(-50%);
	}

	.session-row:hover .session-delete,
	.session-row:focus-within .session-delete {
		opacity: 1;
	}

	.session-row:hover .session-open small,
	.session-row:focus-within .session-open small {
		opacity: 0;
	}

	.session-group .session-delete:hover:not(:disabled) {
		color: var(--danger);
		background: color-mix(in oklch, var(--danger) 12%, transparent);
		border-color: color-mix(in oklch, var(--danger) 42%, var(--border));
	}

	.rail-count {
		margin-left: auto;
		color: var(--text-faint);
		font-family: var(--mono);
		font-size: 10px;
	}

	.navigator-empty {
		margin: 24px 10px;
		color: var(--text-faint);
		font-size: 12px;
		line-height: 1.65;
	}

	.main-panel {
		display: flex;
		flex-direction: column;
		min-width: 0;
		min-height: 0;
		background: oklch(0.17 0.009 72);
		border: 1px solid var(--border);
		border-radius: var(--radius-panel);
		box-shadow: var(--shadow-panel);
		overflow: hidden;
	}

	.main-panel > wiki-chat {
		flex: 1;
		min-height: 0;
	}

	.main-header {
		align-items: center;
		padding-inline: clamp(18px, 3vw, 38px);
		background: color-mix(in oklch, var(--bg-raised) 64%, transparent);
	}

	.main-actions {
		display: flex;
		gap: 7px;
		align-items: center;
	}

	.danger-action:hover:not(:disabled) {
		color: var(--danger);
		border-color: color-mix(in oklch, var(--danger) 52%, var(--border));
	}

	.empty-panel {
		align-items: center;
		justify-content: center;
	}

	.empty {
		max-width: 39ch;
		padding: 32px;
		color: var(--text-faint);
	}

	.empty p {
		margin: 10px 0 20px;
		line-height: 1.75;
	}

	@media (min-width: 901px) {
		wiki-app[data-rail-collapsed] .app-rail,
		wiki-app[data-focus-mode] .app-rail {
			display: none;
		}

		wiki-app[data-rail-collapsed] .chat-workspace {
			grid-template-columns: var(--navigator-width, 320px) minmax(0, 1fr);
		}

		wiki-app[data-rail-collapsed] .wiki-workspace,
		wiki-app[data-focus-mode] .wiki-workspace,
		wiki-app[data-rail-collapsed] .settings-workspace,
		wiki-app[data-focus-mode] .settings-workspace {
			grid-template-columns: minmax(0, 1fr);
		}

		wiki-app[data-rail-collapsed] wiki-browser,
		wiki-app[data-focus-mode] wiki-browser,
		wiki-app[data-rail-collapsed] wiki-settings,
		wiki-app[data-focus-mode] wiki-settings {
			grid-column: 1;
		}

		wiki-app[data-focus-mode] .chat-workspace {
			grid-template-columns: minmax(0, 1fr);
		}

		wiki-app[data-focus-mode] .chat-workspace .navigator {
			display: none;
		}
	}

	@media (max-width: 900px) {
		.app-topbar,
		.panel-sash {
			display: none;
		}

		.compact-topbar {
			display: grid;
			grid-template-columns: auto 1fr auto;
			gap: 10px;
			align-items: center;
			min-height: 50px;
			padding: max(7px, env(safe-area-inset-top)) 10px 7px;
			background: var(--bg-raised);
			border-bottom: 1px solid var(--border);
		}

		.compact-topbar > span {
			min-width: 0;
			overflow: hidden;
			font-size: 12px;
			font-weight: 650;
			text-align: center;
			text-overflow: ellipsis;
			white-space: nowrap;
		}

		.compact-topbar button {
			min-height: 31px;
			padding-inline: 8px;
			font-size: 11px;
		}

		.workspace {
			grid-template-columns: minmax(0, 1fr);
			gap: 0;
			padding: 0;
		}

		.app-rail {
			display: none;
		}

		.navigator {
			position: fixed;
			z-index: 7;
			top: 0;
			bottom: 0;
			left: 0;
			width: min(340px, calc(100vw - 36px));
			border-radius: 0 var(--radius-panel) var(--radius-panel) 0;
			box-shadow: 18px 0 38px oklch(0.06 0.006 72 / 0.52);
			transform: translateX(-105%);
			transition: transform 180ms cubic-bezier(0.16, 1, 0.3, 1);
			animation: none;
		}

		.navigator[data-open] {
			transform: translateX(0);
		}

		.navigator-close,
		.mobile-only {
			display: inline-flex;
		}

		.navigator-actions {
			grid-template-columns: auto minmax(0, 1fr);
		}

		.navigator-actions .nav-new {
			display: inline-flex;
		}

		.main-header {
			min-height: 60px;
			padding-block: 11px;
		}

		.wiki-workspace wiki-browser {
			grid-column: 1;
		}
	}
`;

export const chatStyles = css`
	wiki-chat {
		display: block;
		min-width: 0;
		min-height: 0;
		height: 100%;
		overflow: hidden;
	}

	.thread {
		position: relative;
		display: flex;
		flex-direction: column;
		min-width: 0;
		min-height: 0;
		height: 100%;
	}

	button.citation {
		display: inline;
		min-height: 0;
		margin: 0;
		padding: 0.08em 0.3em;
		color: oklch(0.82 0.075 152);
		font-family: var(--mono);
		font-size: 0.86em;
		overflow-wrap: anywhere;
		background: var(--bg-raised);
		border: 1px solid color-mix(in oklch, var(--brand-dim) 80%, var(--border));
		border-radius: 4px;
		cursor: pointer;
	}

	button.citation:hover:not(:disabled) {
		color: oklch(0.9 0.08 152);
		background: var(--bg-active);
		border-color: var(--brand-dim);
	}

	.source-peek {
		position: absolute;
		z-index: 5;
		top: 10px;
		right: 10px;
		bottom: 96px;
		display: flex;
		flex-direction: column;
		width: min(520px, calc(100% - 40px));
		overflow: hidden;
		background: oklch(0.15 0.008 72);
		border: 1px solid var(--border-strong);
		border-radius: 12px;
		box-shadow: var(--shadow-panel-strong);
		animation: peek-in 180ms cubic-bezier(0.16, 1, 0.3, 1);
	}

	@keyframes peek-in {
		from {
			opacity: 0;
			transform: translateX(14px);
		}

		to {
			opacity: 1;
			transform: translateX(0);
		}
	}

	.source-peek-header {
		display: flex;
		gap: 10px;
		align-items: center;
		justify-content: space-between;
		padding: 9px 10px 9px 13px;
		border-bottom: 1px solid var(--border);
	}

	.source-peek-header code {
		overflow: hidden;
		color: var(--text);
		font-size: 12px;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.source-peek-close {
		display: grid;
		flex: 0 0 auto;
		place-items: center;
		width: 24px;
		min-height: 24px;
		padding: 0;
		color: var(--text-faint);
		font-size: 11px;
		border-color: transparent;
	}

	.source-peek-body {
		flex: 1;
		min-height: 0;
		overflow: auto;
	}

	.source-peek-body pre {
		min-width: max-content;
		margin: 0;
		padding: 10px 14px 14px 0;
		color: var(--text-dim);
		font-size: 11.5px;
		line-height: 1.6;
	}

	.source-line {
		display: block;
		padding-right: 12px;
		white-space: pre;
	}

	.source-line-no {
		display: inline-block;
		width: 52px;
		margin-right: 12px;
		color: var(--text-faint);
		text-align: right;
		user-select: none;
	}

	.source-line.cited {
		color: var(--text);
		background: color-mix(in oklch, var(--brand-dim) 36%, transparent);
	}

	.source-line.cited .source-line-no {
		color: var(--brand);
	}

	.source-peek-note {
		margin: 14px;
		color: var(--text-faint);
		font-size: 12px;
	}

	.source-peek-footer {
		padding: 7px 13px;
		color: var(--text-faint);
		font-size: 10.5px;
		border-top: 1px solid var(--border);
	}

	.jump-latest {
		position: absolute;
		z-index: 4;
		bottom: 96px;
		left: 50%;
		display: flex;
		gap: 6px;
		align-items: center;
		min-height: 30px;
		padding: 3px 12px;
		color: var(--text-dim);
		font-size: 12px;
		background: var(--bg-raised);
		border: 1px solid var(--border-strong);
		border-radius: 999px;
		box-shadow: var(--shadow-panel-strong);
		transform: translateX(-50%);
		animation: jump-in 160ms ease-out;
	}

	@keyframes jump-in {
		from {
			opacity: 0;
			transform: translate(-50%, 6px);
		}

		to {
			opacity: 1;
			transform: translate(-50%, 0);
		}
	}

	.transcript {
		display: flex;
		flex: 1;
		flex-direction: column;
		align-items: center;
		gap: clamp(22px, 3.5vh, 38px);
		min-width: 0;
		padding: clamp(24px, 4vw, 44px) clamp(16px, 4vw, 56px) 30px;
		overflow-x: hidden;
		overflow-y: auto;
		overscroll-behavior: contain;
		mask-image: linear-gradient(to bottom, transparent, black 26px, black calc(100% - 22px), transparent);
	}

	.turn {
		width: min(100%, 78ch);
		min-width: 0;
	}

	.turn-label {
		margin-bottom: 7px;
		color: var(--text-faint);
		font-size: 10.5px;
		font-weight: 700;
		letter-spacing: 0.11em;
		text-transform: uppercase;
	}

	.user-turn {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
	}

	.user-turn .turn-label {
		margin-right: 12px;
	}

	.message {
		min-width: 0;
		max-width: 100%;
	}

	.message.user {
		max-width: min(88%, 64ch);
		padding: 9px 13px;
		overflow-wrap: anywhere;
		white-space: pre-wrap;
		background: var(--bg-raised);
		border: 1px solid var(--border-strong);
		border-radius: var(--radius);
	}

	.assistant-turn {
		display: flex;
		flex-direction: column;
		gap: 18px;
	}

	.answer {
		min-width: 0;
	}

	.message.assistant {
		color: var(--text);
		font-size: 15px;
		line-height: 1.72;
		white-space: normal;
		overflow-wrap: break-word;
	}

	.message.assistant > :first-child {
		margin-top: 0;
	}

	.message.assistant > :last-child {
		margin-bottom: 0;
	}

	.message.assistant h1,
	.message.assistant h2,
	.message.assistant h3,
	.message.assistant h4 {
		max-width: 34em;
		margin: 1.65em 0 0.58em;
		color: oklch(0.94 0.019 82);
		font-weight: 650;
		line-height: 1.28;
		letter-spacing: -0.012em;
	}

	.message.assistant h1 {
		font-size: clamp(1.55rem, 3vw, 1.95rem);
	}

	.message.assistant h2 {
		padding-bottom: 0.3em;
		font-size: clamp(1.3rem, 2vw, 1.55rem);
		border-bottom: 1px solid var(--border);
	}

	.message.assistant h3 {
		font-size: 1.16rem;
	}

	.message.assistant h4 {
		font-size: 1rem;
	}

	.message.assistant p,
	.message.assistant ul,
	.message.assistant ol,
	.message.assistant blockquote,
	.message.assistant table,
	.message.assistant pre {
		margin: 0.82em 0;
	}

	.message.assistant ul,
	.message.assistant ol {
		padding-left: 1.5em;
	}

	.message.assistant li + li {
		margin-top: 0.32em;
	}

	.message.assistant blockquote {
		padding: 0.15em 0 0.15em 1em;
		color: var(--text-dim);
		border-left: 2px solid var(--border-strong);
	}

	.message.assistant blockquote > :first-child {
		margin-top: 0;
	}

	.message.assistant blockquote > :last-child {
		margin-bottom: 0;
	}

	.message.assistant hr {
		margin: 1.7em 0;
		border: 0;
		border-top: 1px solid var(--border);
	}

	.message.assistant table {
		display: block;
		width: max-content;
		max-width: 100%;
		overflow-x: auto;
		border-spacing: 0;
		border-collapse: collapse;
	}

	.message.assistant th,
	.message.assistant td {
		padding: 7px 10px;
		text-align: left;
		vertical-align: top;
		border: 1px solid var(--border);
	}

	.message.assistant th {
		color: var(--text);
		background: var(--bg-raised);
	}

	.message.assistant pre {
		width: 100%;
		max-width: 100%;
		padding: 12px 14px;
		overflow: auto;
		color: var(--text-dim);
		white-space: pre;
		background: var(--bg-inset);
		border: 1px solid var(--border);
		border-radius: var(--radius);
	}

	.message.assistant :not(pre) > code {
		padding: 0.12em 0.34em;
		overflow-wrap: anywhere;
		color: oklch(0.84 0.065 145);
		background: var(--bg-raised);
		border: 1px solid var(--border);
		border-radius: 3px;
	}

	.message.assistant a {
		color: var(--brand);
		text-underline-offset: 0.18em;
	}

	.queue-status {
		color: var(--text-dim);
	}

	.streaming-cursor {
		display: inline-block;
		margin-left: 2px;
		color: var(--brand);
		animation: cursor-blink 1.05s steps(1) infinite;
	}

	@keyframes cursor-blink {
		50% {
			opacity: 0.16;
		}
	}

	.composer {
		display: flex;
		flex-direction: column;
		align-self: center;
		width: min(100% - clamp(24px, 4vw, 40px), 78ch);
		margin: 0 0 max(12px, env(safe-area-inset-bottom));
		padding: 4px 10px 8px;
		background: color-mix(in oklch, var(--bg-raised) 88%, var(--bg));
		border: 1px solid var(--border);
		border-radius: 14px;
		box-shadow: var(--shadow-panel);
		transition:
			border-color 140ms ease-out,
			box-shadow 140ms ease-out;
	}

	.composer:focus-within {
		border-color: color-mix(in oklch, var(--brand) 34%, var(--border-strong));
		box-shadow: var(--shadow-panel-strong);
	}

	.composer textarea {
		min-width: 0;
		min-height: 44px;
		max-height: 200px;
		padding: 11px 4px 4px;
		resize: none;
		color: var(--text);
		background: transparent;
		border: 0;
	}

	.composer textarea:focus-visible {
		outline: none;
	}

	.composer textarea::placeholder {
		color: var(--text-faint);
	}

	.composer-bar {
		display: flex;
		gap: 8px;
		align-items: center;
		min-height: 36px;
	}

	.composer-attach {
		display: grid;
		flex: 0 0 auto;
		place-items: center;
		width: 30px;
		min-height: 30px;
		padding: 0;
		color: var(--text-faint);
		font-size: 15px;
		border-color: transparent;
		border-radius: 8px;
	}

	.composer-attach:hover:not(:disabled) {
		color: var(--text);
		border-color: var(--border);
	}

	.attachment-strip {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		align-items: center;
		padding: 2px 2px 6px;
	}

	.attachment-chip {
		display: inline-flex;
		gap: 6px;
		align-items: center;
		max-width: 260px;
		padding: 3px 4px 3px 9px;
		color: var(--text-dim);
		font-size: 11.5px;
		background: var(--bg-inset);
		border: 1px solid var(--border);
		border-radius: 999px;
	}

	.attachment-name {
		overflow: hidden;
		font-family: var(--mono);
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.attachment-chip small {
		color: var(--text-faint);
		white-space: nowrap;
	}

	.attachment-remove {
		display: grid;
		place-items: center;
		width: 18px;
		min-height: 18px;
		padding: 0;
		color: var(--text-faint);
		font-size: 10px;
		border-color: transparent;
		border-radius: 50%;
	}

	.attachment-remove:hover:not(:disabled) {
		color: var(--danger);
		background: color-mix(in oklch, var(--danger) 14%, transparent);
	}

	.attachment-error {
		color: var(--danger);
		font-size: 11.5px;
	}

	.composer-hint {
		color: color-mix(in oklch, var(--text-faint) 72%, transparent);
		font-size: 11px;
		white-space: nowrap;
	}

	.composer-spacer {
		flex: 1;
	}

	.composer-model {
		max-width: 220px;
		min-height: 30px;
		padding: 4px 8px;
		overflow: hidden;
		color: var(--text-dim);
		font: inherit;
		font-size: 12px;
		text-overflow: ellipsis;
		background: transparent;
		border: 1px solid transparent;
		border-radius: 8px;
		cursor: pointer;
	}

	.composer-model:hover:not(:disabled) {
		color: var(--text);
		background: var(--bg-raised);
		border-color: var(--border);
	}

	.composer-model:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: 2px;
	}

	.composer-model:disabled {
		opacity: 0.5;
		cursor: default;
	}

	.composer-send {
		display: grid;
		flex: 0 0 auto;
		place-items: center;
		width: 32px;
		min-height: 32px;
		padding: 0;
		color: oklch(0.15 0.02 144);
		font-size: 15px;
		background: var(--brand);
		border: 0;
		border-radius: 50%;
		transition:
			background 140ms ease-out,
			opacity 140ms ease-out;
	}

	.composer-send:hover:not(:disabled) {
		color: oklch(0.13 0.02 144);
		background: color-mix(in oklch, var(--brand) 86%, white);
		border: 0;
	}

	.composer-send:disabled {
		color: var(--text-faint);
		background: var(--bg-raised);
		box-shadow: 0 0 0 1px var(--border);
		opacity: 1;
	}

	.composer-send.stop {
		color: var(--text);
		font-size: 11px;
		background: var(--bg-raised);
		border: 1px solid var(--border-strong);
	}

	.composer-send.stop:hover {
		color: var(--danger);
		border-color: color-mix(in oklch, var(--danger) 55%, var(--border));
	}

	.tool-trace {
		min-width: 0;
		background: color-mix(in oklch, var(--bg-inset) 55%, transparent);
		border: 1px solid var(--border);
		border-radius: 10px;
	}

	.trace-summary {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto;
		gap: 9px;
		align-items: center;
		min-height: 40px;
		padding: 8px 11px;
		color: var(--text-dim);
		font-size: 12px;
		font-weight: 600;
		cursor: pointer;
		list-style: none;
	}

	.trace-summary::-webkit-details-marker,
	.tool-call > summary::-webkit-details-marker {
		display: none;
	}

	.trace-summary:hover,
	.tool-call > summary:hover {
		color: var(--text);
		background: var(--bg-raised);
	}

	.trace-disclosure {
		width: 7px;
		height: 7px;
		border-right: 1.5px solid currentColor;
		border-bottom: 1.5px solid currentColor;
		transform: rotate(-45deg);
		transition: transform 140ms ease-out;
	}

	.tool-trace[open] .trace-disclosure {
		transform: rotate(45deg) translate(-1px, -1px);
	}

	.trace-state {
		color: var(--text-faint);
		font-weight: 500;
	}

	.tool-trace[open] > .trace-summary {
		border-bottom: 1px solid var(--border);
	}

	.tool-trace-list {
		position: relative;
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: 8px 10px 10px 12px;
	}

	.tool-trace-list::before {
		content: "";
		position: absolute;
		top: 16px;
		bottom: 16px;
		left: 19px;
		width: 1px;
		background: var(--border);
	}

	.tool-trace[open] > .tool-trace-list,
	.tool-call[open] > .tool-body {
		animation: disclosure-in 140ms ease-out;
	}

	@keyframes disclosure-in {
		from {
			opacity: 0;
			transform: translateY(-4px);
		}

		to {
			opacity: 1;
			transform: translateY(0);
		}
	}

	.tool-call {
		position: relative;
		min-width: 0;
		overflow: hidden;
		color: var(--text-dim);
		font-size: 12px;
		background: transparent;
		border: 1px solid transparent;
		border-radius: 7px;
	}

	.tool-call[open] {
		background: var(--bg-inset);
		border-color: var(--border);
	}

	.tool-call[open].running {
		border-color: var(--brand-dim);
	}

	.tool-call[open].failed {
		border-color: color-mix(in oklch, var(--danger) 68%, var(--border));
	}

	.tool-call > summary {
		display: grid;
		grid-template-columns: 13px auto minmax(0, 1fr) auto;
		gap: 8px;
		align-items: center;
		min-height: 30px;
		padding: 4px 9px 4px 2px;
		cursor: pointer;
		list-style: none;
	}

	.tool-status {
		width: 7px;
		height: 7px;
		margin-left: 1px;
		background: var(--ok);
		outline: 3px solid color-mix(in oklch, var(--bg-inset) 55%, oklch(0.17 0.009 72));
		border-radius: 50%;
	}

	.tool-call.running .tool-status {
		background: var(--brand);
		animation: running-pulse 1.4s ease-in-out infinite;
	}

	@keyframes running-pulse {
		50% {
			opacity: 0.35;
		}
	}

	.tool-call.failed .tool-status {
		background: var(--danger);
	}

	.tool-name {
		color: var(--text);
		font-family: var(--mono);
		font-weight: 650;
	}

	.tool-call > summary code {
		min-width: 0;
		overflow: hidden;
		color: var(--text-faint);
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.tool-meta {
		color: var(--text-faint);
		white-space: nowrap;
	}

	.tool-call.running .tool-meta {
		color: var(--brand);
	}

	.tool-call.failed .tool-meta {
		color: var(--danger);
	}

	.tool-body {
		min-width: 0;
		padding: 9px;
		border-top: 1px solid var(--border);
	}

	.tool-body pre {
		max-width: 100%;
		max-height: 260px;
		margin: 0;
		overflow: auto;
		color: var(--text-dim);
		white-space: pre;
	}

	.tool-section + .tool-section {
		margin-top: 10px;
	}

	.tool-section > span,
	.terminal-label {
		display: block;
		margin-bottom: 4px;
		color: var(--text-faint);
		font-size: 10px;
		font-weight: 650;
		letter-spacing: 0.09em;
		text-transform: uppercase;
	}

	.terminal {
		min-width: 0;
		padding: 8px 9px;
		background: oklch(0.11 0.006 72);
		border: 1px solid oklch(0.23 0.009 72);
		border-radius: 3px;
	}

	.terminal-output {
		color: var(--text-dim);
	}

	.placeholder {
		color: var(--text-faint) !important;
		font-style: italic;
	}

	.tool-prompt {
		color: var(--brand);
	}

	.tool-truncated {
		margin: 8px 0 0;
		color: var(--warn);
		font-size: 11px;
	}

	.banner {
		padding: 10px 14px;
		color: var(--text-dim);
		background: color-mix(in oklch, var(--warn) 8%, var(--bg));
		border: 1px solid color-mix(in oklch, var(--warn) 60%, var(--border));
		border-radius: var(--radius);
	}

	.banner h4 {
		margin: 0 0 6px;
		color: var(--warn);
		font-size: 13px;
	}

	.banner p {
		margin: 0;
	}

	.banner ul {
		margin: 6px 0 0;
		padding-left: 18px;
		font-family: var(--mono);
		font-size: 12px;
	}

	.banner.error {
		background: color-mix(in oklch, var(--danger) 8%, var(--bg));
		border-color: color-mix(in oklch, var(--danger) 65%, var(--border));
	}

	.banner.error h4 {
		color: var(--danger);
	}

	.notice {
		width: min(100%, 78ch);
		padding: 2px 0;
		color: var(--text-faint);
		font-size: 12px;
	}

	.notice p {
		margin: 0;
	}

	.feedback {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		align-items: center;
		width: min(100%, 78ch);
		color: var(--text-faint);
		font-size: 12px;
	}

	.feedback-error {
		color: var(--danger);
	}

	@media (max-width: 800px) {
		.transcript {
			padding: 22px 14px;
		}

		.composer {
			padding-inline: 12px;
		}
	}

	@media (max-width: 520px) {
		.message.user {
			max-width: 94%;
		}

		.tool-call > summary {
			grid-template-columns: auto minmax(0, 1fr) auto;
		}

		.tool-call > summary code {
			grid-column: 2 / -1;
			grid-row: 2;
		}

		.composer-hint {
			display: none;
		}

		.composer-model {
			max-width: 150px;
		}
	}
`;

export const wikiStyles = css`
	wiki-browser {
		display: grid;
		grid-column: 2 / -1;
		grid-template-columns: var(--navigator-width, 320px) minmax(0, 1fr);
		min-width: 0;
		min-height: 0;
		height: 100%;
		gap: var(--panel-gap);
	}

	wiki-browser .pages {
		display: flex;
		flex-direction: column;
		min-width: 0;
		min-height: 0;
		padding: 0;
		overflow-y: auto;
		background: oklch(0.18 0.009 72);
		border: 1px solid var(--border);
		border-radius: var(--radius-panel);
		box-shadow: var(--shadow-panel);
		overflow: hidden;
	}

	wiki-browser .wiki-navigator-header,
	wiki-browser .wiki-page-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		min-height: 56px;
		padding: 10px 16px 9px;
		border-bottom: 1px solid var(--border);
	}

	wiki-browser h1 {
		margin: 0;
		color: var(--text);
		font-size: 17px;
		font-weight: 650;
	}

	wiki-browser .wiki-nav-close,
	wiki-browser .wiki-nav-open {
		display: none;
	}

	wiki-browser .wiki-search {
		padding: 10px 12px;
		border-bottom: 1px solid var(--border);
	}

	wiki-browser .pages input {
		width: 100%;
		padding: 7px 10px;
		color: var(--text);
		background: var(--bg-inset);
		border: 1px solid var(--border);
		border-radius: var(--radius);
	}

	wiki-browser .wiki-page-list {
		flex: 1;
		min-height: 0;
		padding: 8px;
		overflow-y: auto;
	}

	wiki-browser .wiki-page-list ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	wiki-browser .wiki-page-list li button {
		display: block;
		width: 100%;
		padding: 8px;
		color: var(--text-dim);
		text-align: left;
		border-color: transparent;
	}

	wiki-browser .page {
		display: block;
		min-width: 0;
		min-height: 0;
		padding: 0;
		overflow-x: hidden;
		overflow-y: auto;
		background: oklch(0.17 0.009 72);
		border: 1px solid var(--border);
		border-radius: var(--radius-panel);
		box-shadow: var(--shadow-panel);
	}

	wiki-browser .page > article,
	wiki-browser .page > .empty,
	wiki-browser .page > .banner {
		width: min(100%, 82ch);
		margin: 0 auto;
		padding: clamp(20px, 4vw, 38px);
	}

	wiki-browser .page > article > h2 {
		margin-top: 0;
	}

	wiki-browser .page pre {
		max-width: 100%;
		overflow: auto;
		white-space: pre;
	}

	wiki-browser .page-body {
		color: var(--text);
		font-size: 15px;
		line-height: 1.72;
		overflow-wrap: break-word;
	}

	wiki-browser .page-body h1,
	wiki-browser .page-body h2,
	wiki-browser .page-body h3,
	wiki-browser .page-body h4 {
		margin: 1.6em 0 0.55em;
		color: oklch(0.94 0.019 82);
		font-weight: 650;
		line-height: 1.28;
		letter-spacing: -0.012em;
	}

	wiki-browser .page-body h1 {
		font-size: 1.5rem;
	}

	wiki-browser .page-body h2 {
		padding-bottom: 0.3em;
		font-size: 1.3rem;
		border-bottom: 1px solid var(--border);
	}

	wiki-browser .page-body h3 {
		font-size: 1.12rem;
	}

	wiki-browser .page-body p,
	wiki-browser .page-body ul,
	wiki-browser .page-body ol,
	wiki-browser .page-body blockquote,
	wiki-browser .page-body table,
	wiki-browser .page-body pre {
		margin: 0.8em 0;
	}

	wiki-browser .page-body ul,
	wiki-browser .page-body ol {
		padding-left: 1.5em;
	}

	wiki-browser .page-body blockquote {
		padding: 0.15em 0 0.15em 1em;
		color: var(--text-dim);
		border-left: 2px solid var(--border-strong);
	}

	wiki-browser .page-body table {
		display: block;
		width: max-content;
		max-width: 100%;
		overflow-x: auto;
		border-spacing: 0;
		border-collapse: collapse;
	}

	wiki-browser .page-body th,
	wiki-browser .page-body td {
		padding: 7px 10px;
		text-align: left;
		vertical-align: top;
		border: 1px solid var(--border);
	}

	wiki-browser .page-body th {
		color: var(--text);
		background: var(--bg-raised);
	}

	wiki-browser .page-body pre {
		padding: 12px 14px;
		color: var(--text-dim);
		background: var(--bg-inset);
		border: 1px solid var(--border);
		border-radius: var(--radius);
	}

	wiki-browser .page-body :not(pre) > code {
		padding: 0.12em 0.34em;
		overflow-wrap: anywhere;
		color: oklch(0.84 0.065 145);
		background: var(--bg-raised);
		border: 1px solid var(--border);
		border-radius: 3px;
	}

	wiki-browser .page code {
		overflow-wrap: anywhere;
	}

	wiki-browser .page table {
		display: block;
		max-width: 100%;
		overflow-x: auto;
	}

	wiki-browser .page .sources {
		margin-top: 24px;
		padding-top: 12px;
		color: var(--text-faint);
		font-family: var(--mono);
		font-size: 12px;
		border-top: 1px solid var(--border);
	}

	wiki-browser .hit {
		padding: 6px 8px;
		cursor: pointer;
		border-radius: 4px;
	}

	wiki-browser .hit:hover {
		background: var(--bg-raised);
	}

	wiki-browser .hit .heading {
		color: var(--text-dim);
		font-size: 12px;
	}

	wiki-browser .hit .snippet {
		display: -webkit-box;
		overflow: hidden;
		color: var(--text-faint);
		font-size: 11.5px;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
	}

	@media (max-width: 800px) {
		wiki-browser {
			grid-column: 1;
			grid-template-columns: minmax(0, 1fr);
		}

		wiki-browser .pages {
			position: fixed;
			z-index: 7;
			top: 0;
			bottom: 0;
			left: 0;
			width: min(340px, calc(100vw - 36px));
			box-shadow: 18px 0 38px oklch(0.06 0.006 72 / 0.52);
			transform: translateX(-105%);
			transition: transform 180ms cubic-bezier(0.16, 1, 0.3, 1);
		}

		wiki-browser .pages[data-open] {
			transform: translateX(0);
		}

		wiki-browser .wiki-nav-close,
		wiki-browser .wiki-nav-open {
			display: inline-flex;
		}
	}
`;

export const settingsStyles = css`
	wiki-settings {
		display: grid;
		grid-column: 2 / -1;
		min-width: 0;
		min-height: 0;
		height: 100%;
	}

	.settings-panel {
		display: grid;
		grid-template-columns: 216px minmax(0, 1fr);
		min-width: 0;
		min-height: 0;
		overflow: hidden;
		background: oklch(0.17 0.009 72);
		border: 1px solid var(--border);
		border-radius: var(--radius-panel);
		box-shadow: var(--shadow-panel);
	}

	.settings-nav {
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: 12px 10px;
		overflow-y: auto;
		background: oklch(0.155 0.009 72);
		border-right: 1px solid color-mix(in oklch, var(--border) 76%, transparent);
	}

	.settings-back {
		display: flex;
		gap: 8px;
		align-items: center;
		margin-bottom: 14px;
		padding: 7px 9px;
		color: var(--text-faint);
		text-align: left;
		border-color: transparent;
	}

	.settings-group-label {
		margin: 10px 0 3px;
		padding: 0 9px;
		color: var(--text-faint);
		font-size: 10px;
		font-weight: 700;
		letter-spacing: 0.1em;
		text-transform: uppercase;
	}

	.settings-nav-item {
		width: 100%;
		padding: 7px 9px;
		text-align: left;
		border-color: transparent;
	}

	.settings-nav-item[aria-current="page"] {
		color: var(--text);
		background: var(--bg-active);
		border-color: color-mix(in oklch, var(--brand-dim) 84%, var(--border));
	}

	.settings-content {
		min-width: 0;
		padding: clamp(22px, 3vw, 36px) clamp(18px, 3vw, 40px) 44px;
		overflow-y: auto;
	}

	.settings-content > h1 {
		margin: 0 0 18px;
		color: var(--text);
		font-size: 20px;
		font-weight: 650;
		letter-spacing: -0.015em;
	}

	.settings-content > .setting-card,
	.settings-content > .settings-section-label,
	.settings-content > .banner,
	.settings-content > .empty {
		max-width: 640px;
	}

	.settings-section-label {
		margin: 22px 0 8px;
		color: var(--text-dim);
		font-size: 12px;
		font-weight: 650;
	}

	.settings-section-label:first-of-type {
		margin-top: 0;
	}

	.setting-card {
		background: color-mix(in oklch, var(--bg-inset) 68%, transparent);
		border: 1px solid var(--border);
		border-radius: 12px;
	}

	.setting-card + .setting-card {
		margin-top: 14px;
	}

	.setting-row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		gap: 18px;
		align-items: center;
		padding: 13px 16px;
	}

	.setting-row + .setting-row {
		border-top: 1px solid color-mix(in oklch, var(--border) 72%, transparent);
	}

	.setting-text {
		display: flex;
		flex-direction: column;
		gap: 3px;
		min-width: 0;
	}

	.setting-title {
		color: var(--text);
		font-size: 13.5px;
		font-weight: 600;
	}

	.setting-desc {
		color: var(--text-faint);
		font-size: 12px;
		line-height: 1.55;
	}

	.setting-saved {
		margin-left: 6px;
		color: var(--brand);
	}

	.setting-fact {
		max-width: 300px;
		overflow: hidden;
		color: var(--text-dim);
		font-size: 12px;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.setting-select {
		min-height: 32px;
		padding: 5px 10px;
		color: var(--text);
		font: inherit;
		font-size: 13px;
		background: var(--bg-raised);
		border: 1px solid var(--border);
		border-radius: 8px;
	}

	.setting-select:focus-visible {
		outline: 2px solid var(--brand);
		outline-offset: 2px;
	}

	.meter-row .usage-track {
		margin-top: 8px;
	}

	.usage-track {
		height: 5px;
		max-width: 380px;
		overflow: hidden;
		background: var(--bg-inset);
		border-radius: 999px;
	}

	.usage-fill {
		height: 100%;
		background: var(--brand);
		border-radius: 999px;
		transition: width 300ms cubic-bezier(0.16, 1, 0.3, 1);
	}

	.usage-fill.warm {
		background: var(--warn);
	}

	.usage-fill.hot {
		background: var(--danger);
	}

	@media (max-width: 900px) {
		wiki-settings {
			grid-column: 1;
		}

		.settings-panel {
			grid-template-columns: minmax(0, 1fr);
			grid-template-rows: auto minmax(0, 1fr);
		}

		.settings-nav {
			flex-direction: row;
			flex-wrap: wrap;
			align-items: center;
			border-right: 0;
			border-bottom: 1px solid color-mix(in oklch, var(--border) 76%, transparent);
		}

		.settings-back {
			margin-bottom: 0;
		}

		.settings-group-label {
			display: none;
		}

		.settings-nav-item {
			width: auto;
		}

		.setting-row {
			grid-template-columns: minmax(0, 1fr);
		}
	}
`;

export const reviewStyles = css`
	wiki-review {
		display: grid;
		grid-column: 2 / -1;
		grid-template-columns: var(--navigator-width, 320px) minmax(0, 1fr);
		min-width: 0;
		min-height: 0;
		height: 100%;
		gap: var(--panel-gap);
	}

	.review-list {
		display: flex;
		flex-direction: column;
		min-width: 0;
		min-height: 0;
		overflow: hidden;
		background: oklch(0.18 0.009 72);
		border: 1px solid var(--border);
		border-radius: var(--radius-panel);
		box-shadow: var(--shadow-panel);
	}

	.review-list-header {
		display: flex;
		align-items: center;
		min-height: 56px;
		padding: 10px 16px 9px;
		border-bottom: 1px solid var(--border);
	}

	.review-list-header h1,
	.review-detail-header h1 {
		margin: 0;
		color: var(--text);
		font-size: 17px;
		font-weight: 650;
		letter-spacing: -0.015em;
	}

	.review-items {
		flex: 1;
		min-height: 0;
		padding: 8px;
		overflow-y: auto;
	}

	.review-item {
		display: flex;
		flex-direction: column;
		gap: 3px;
		align-items: flex-start;
		width: 100%;
		padding: 9px 10px;
		text-align: left;
		border-color: transparent;
	}

	.review-item + .review-item {
		margin-top: 2px;
	}

	.review-item[aria-current="true"] {
		color: var(--text);
		background: var(--bg-active);
		border-color: color-mix(in oklch, var(--brand-dim) 78%, var(--border));
	}

	.review-item-title {
		max-width: 100%;
		overflow: hidden;
		color: var(--text-dim);
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.review-item[aria-current="true"] .review-item-title {
		color: var(--text);
	}

	.review-item small {
		color: var(--text-faint);
		font-size: 10.5px;
	}

	.review-empty {
		margin: 22px 12px;
		color: var(--text-faint);
		font-size: 12px;
		line-height: 1.7;
	}

	.review-detail {
		display: flex;
		flex-direction: column;
		min-width: 0;
		min-height: 0;
		overflow: hidden;
		background: oklch(0.17 0.009 72);
		border: 1px solid var(--border);
		border-radius: var(--radius-panel);
		box-shadow: var(--shadow-panel);
	}

	.review-detail-header {
		display: flex;
		gap: 14px;
		align-items: center;
		justify-content: space-between;
		min-height: 56px;
		padding: 10px 16px 9px;
		border-bottom: 1px solid color-mix(in oklch, var(--border) 76%, transparent);
	}

	.review-actions {
		display: flex;
		flex: 0 0 auto;
		gap: 7px;
		align-items: center;
	}

	.review-reject-comment {
		width: 180px;
		padding: 6px 9px;
		color: var(--text);
		background: var(--bg-inset);
		border: 1px solid var(--border);
		border-radius: 8px;
	}

	.review-notice {
		margin: 10px 16px 0;
		color: var(--brand);
		font-size: 12px;
	}

	.review-changes {
		flex: 1;
		width: min(100%, 86ch);
		min-height: 0;
		margin: 0 auto;
		padding: clamp(16px, 3vw, 28px);
		overflow-y: auto;
	}

	.review-change + .review-change {
		margin-top: 22px;
	}

	.review-change {
		overflow: hidden;
		border: 1px solid var(--border);
		border-radius: 12px;
	}

	.review-change-header {
		display: flex;
		gap: 10px;
		align-items: center;
		padding: 9px 13px;
		background: color-mix(in oklch, var(--bg-raised) 62%, transparent);
		border-bottom: 1px solid var(--border);
	}

	.review-change-header code {
		overflow: hidden;
		color: var(--text);
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.review-kind {
		flex: 0 0 auto;
		padding: 1px 8px;
		font-size: 10.5px;
		font-weight: 650;
		border: 1px solid var(--border-strong);
		border-radius: 999px;
	}

	.review-kind.create {
		color: var(--brand);
		border-color: var(--brand-dim);
	}

	.review-kind.update {
		color: var(--warn);
		border-color: color-mix(in oklch, var(--warn) 55%, var(--border));
	}

	.review-kind.delete {
		color: var(--danger);
		border-color: color-mix(in oklch, var(--danger) 55%, var(--border));
	}

	.review-change-body {
		padding: 14px 16px;
		color: var(--text);
		font-size: 14px;
		line-height: 1.7;
		overflow-wrap: break-word;
	}

	.review-change-body > :first-child {
		margin-top: 0;
	}

	.review-change-body pre {
		max-width: 100%;
		padding: 10px 12px;
		overflow: auto;
		background: var(--bg-inset);
		border: 1px solid var(--border);
		border-radius: var(--radius);
	}

	.review-change-body table {
		display: block;
		max-width: 100%;
		overflow-x: auto;
		border-collapse: collapse;
	}

	.review-change-body th,
	.review-change-body td {
		padding: 6px 9px;
		border: 1px solid var(--border);
	}

	.review-delete-note {
		margin: 0;
		padding: 14px 16px;
		color: var(--danger);
		font-size: 13px;
	}

	.review-previous {
		border-top: 1px solid var(--border);
	}

	.review-previous summary {
		padding: 8px 13px;
		color: var(--text-faint);
		font-size: 12px;
		cursor: pointer;
	}

	.review-previous pre {
		max-height: 300px;
		margin: 0;
		padding: 10px 14px;
		overflow: auto;
		color: var(--text-faint);
		font-size: 11.5px;
		background: var(--bg-inset);
	}

	.review-sources {
		padding: 8px 13px;
		color: var(--text-faint);
		font-family: var(--mono);
		font-size: 11px;
		border-top: 1px solid var(--border);
	}

	.rail-count.pending {
		color: var(--warn);
		font-weight: 700;
	}

	@media (max-width: 900px) {
		wiki-review {
			grid-column: 1;
			grid-template-columns: minmax(0, 1fr);
			grid-template-rows: minmax(0, 2fr) minmax(0, 3fr);
		}
	}
`;
