import { css } from "lit";

export const shellSidebarStyles = css`
	.sidebar {
		display: flex;
		box-sizing: border-box;
		flex-direction: column;
		border-right: 1px solid var(--border);
		overflow: hidden;
	}

	.header {
		position: relative;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		min-height: 64px;
		box-sizing: border-box;
		padding: 13px 12px;
		border-bottom: 1px solid var(--border);
	}

	h1,
	h2,
	h3 {
		margin: 0;
		font-size: 14px;
		font-weight: 700;
		letter-spacing: 0;
	}

	.sidebar > .header h1 {
		font-size: 12px;
		font-weight: 600;
		letter-spacing: 0.6px;
		line-height: 16px;
		text-transform: uppercase;
	}

	.sidebar > .header .sidebar-toggle,
	.sidebar > .header .chat-title {
		transform: translateY(-1px);
	}

	.sidebar > .header .sidebar-toggle {
		width: 36px;
		height: 36px;
	}

	.sidebar-refresh {
		position: absolute;
		top: 16px;
		left: 54px;
		display: grid;
		width: 32px;
		height: 32px;
		place-items: center;
		border: 0;
		border-radius: 10px;
		background: transparent;
		color: var(--muted-text);
		cursor: pointer;
		opacity: 0;
		pointer-events: none;
		padding: 0;
		transition: opacity 120ms ease;
	}

	.refresh-mark {
		position: relative;
		box-sizing: border-box;
		width: 15px;
		height: 15px;
		border: 1.5px solid currentColor;
		border-right-color: transparent;
		border-radius: 999px;
	}

	.refresh-mark::after {
		position: absolute;
		top: -2px;
		right: -1px;
		width: 5px;
		height: 5px;
		border-top: 1.5px solid currentColor;
		border-right: 1.5px solid currentColor;
		content: "";
		transform: rotate(10deg);
	}

	.sidebar > .header:hover .sidebar-refresh,
	.sidebar-refresh:focus-visible {
		opacity: 1;
		pointer-events: auto;
	}

	.sidebar-refresh:hover:not(:disabled) {
		background: color-mix(in oklch, var(--text) 5%, transparent);
		color: var(--text);
	}

	.project-form {
		display: grid;
		gap: 7px;
		padding: 10px 12px;
		border-bottom: 1px solid var(--border);
	}

	.connector-title {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 0 2px;
		color: var(--faint);
		font-size: 11px;
		font-weight: 760;
		text-transform: uppercase;
	}

	.project-form input {
		border-color: transparent;
		background: color-mix(in oklch, var(--text) 3.5%, var(--surface));
	}

	.project-form .inline-actions {
		justify-content: flex-start;
	}

	.project-form .inline-actions button {
		height: 30px;
		border-color: transparent;
		background: transparent;
		color: var(--muted-text);
	}

	.project-form .inline-actions button:first-child {
		border-color: var(--border);
		background: var(--surface);
		color: var(--text);
	}

	.thread-search {
		position: relative;
		padding: 8px 12px;
	}

	.thread-search input {
		height: 40px;
		padding-right: 50px;
		padding-left: 34px;
		border-color: color-mix(in oklch, var(--text) 13%, transparent);
		background: color-mix(in oklch, var(--text) 4%, var(--surface));
		font-size: 14px;
	}

	.thread-search input::-webkit-search-cancel-button {
		appearance: none;
	}

	.search-mark {
		position: absolute;
		top: 20px;
		left: 24px;
		z-index: 1;
		display: block;
		width: 16px;
		height: 16px;
		color: var(--muted-text);
	}

	.search-mark::before {
		position: absolute;
		top: 2px;
		left: 2px;
		width: 8px;
		height: 8px;
		border: 1.6px solid currentColor;
		border-radius: 999px;
		content: "";
	}

	.search-mark::after {
		position: absolute;
		top: 10px;
		left: 10px;
		width: 6px;
		height: 1.6px;
		border-radius: 999px;
		background: currentColor;
		content: "";
		transform: rotate(45deg);
		transform-origin: left center;
	}

	.clear-search {
		position: absolute;
		top: 14px;
		right: 17px;
		height: 28px;
		border: 0;
		background: transparent;
		color: var(--muted-text);
		font-size: 11px;
		padding: 0 7px;
	}

	.clear-search:hover {
		background: color-mix(in oklch, var(--text) 6%, transparent);
		color: var(--text);
	}

	.nav-stack,
	.workbench-body {
		min-height: 0;
		overflow: auto;
		scrollbar-color: color-mix(in oklch, var(--text) 18%, transparent) transparent;
		scrollbar-width: thin;
	}

	.nav-stack::-webkit-scrollbar,
	.workbench-body::-webkit-scrollbar,
	.tabs::-webkit-scrollbar,
	.diff-body::-webkit-scrollbar,
	.terminal-body::-webkit-scrollbar {
		width: 8px;
		height: 8px;
	}

	.nav-stack::-webkit-scrollbar-thumb,
	.workbench-body::-webkit-scrollbar-thumb,
	.tabs::-webkit-scrollbar-thumb,
	.diff-body::-webkit-scrollbar-thumb,
	.terminal-body::-webkit-scrollbar-thumb {
		border: 2px solid transparent;
		border-radius: 999px;
		background: color-mix(in oklch, var(--text) 18%, transparent);
		background-clip: padding-box;
	}

	.nav-stack::-webkit-scrollbar-track,
	.workbench-body::-webkit-scrollbar-track,
	.tabs::-webkit-scrollbar-track,
	.diff-body::-webkit-scrollbar-track,
	.terminal-body::-webkit-scrollbar-track {
		background: transparent;
	}

	.nav-stack {
		position: relative;
		display: flex;
		flex-direction: column;
		flex: 1 1 0;
		gap: 12px;
		padding: 8px 12px 58px;
		box-shadow: 0 1px 0 var(--panel);
		mask-image: linear-gradient(to bottom, #000 calc(100% - 34px), transparent);
		overscroll-behavior: contain;
		scrollbar-width: none;
	}

	.nav-stack::-webkit-scrollbar {
		width: 0;
		height: 0;
	}

	.section {
		display: grid;
		gap: 2px;
	}

	.section-title {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 5px 8px 3px;
		color: var(--faint);
		font-size: 11px;
		font-weight: 760;
		text-transform: uppercase;
	}

	.section-meta {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}

	.section-action {
		display: grid;
		width: 20px;
		height: 20px;
		place-items: center;
		border: 0;
		border-radius: 7px;
		background: transparent;
		color: var(--muted-text);
		padding: 0;
		font-size: 13px;
		line-height: 1;
	}

	.section-action:hover {
		background: color-mix(in oklch, var(--text) 6%, transparent);
		color: var(--text);
	}

	.item {
		display: grid;
		box-sizing: border-box;
		gap: 1px;
		width: 100%;
		text-align: left;
		border-color: transparent;
		background: transparent;
		padding: 5px 4px;
		border-radius: 8px;
	}

	.item.active {
		background: color-mix(in oklch, var(--text) 6%, transparent);
	}

	.thread-item {
		min-height: 44px;
		align-content: center;
	}

	.thread-meta {
		align-items: center;
		font-size: 11px;
	}

	.thread-meta:empty {
		display: none;
	}

	.thread-action {
		display: grid;
		width: 22px;
		height: 22px;
		place-items: center;
		border-color: transparent;
		border-radius: 6px;
		background: transparent;
		color: var(--muted-text);
		cursor: pointer;
		opacity: 0;
		pointer-events: none;
		padding: 0;
		transition: opacity 120ms ease;
	}

	.thread-action-dots {
		display: inline-grid;
		width: 14px;
		grid-template-columns: repeat(3, 3px);
		gap: 2.5px;
		align-items: center;
		justify-content: center;
	}

	.thread-action-dots span {
		width: 3px;
		height: 3px;
		border-radius: 999px;
		background: currentColor;
	}

	.thread-item:hover .thread-action,
	.thread-item:focus-within .thread-action {
		opacity: 1;
		pointer-events: auto;
	}

	.thread-action:hover:not(:disabled) {
		background: color-mix(in oklch, var(--text) 6%, transparent);
		color: var(--text);
	}

	.thread-empty {
		display: grid;
		box-sizing: border-box;
		gap: 4px;
		align-content: start;
		min-height: 120px;
		margin: 0;
		border: 0;
		border-radius: 0;
		background: transparent;
		padding: 31px 24px 0;
		color: var(--text);
	}

	.thread-empty strong {
		font-size: 14px;
		font-weight: 400;
		line-height: 20px;
	}

	.thread-empty .muted {
		font-size: 13px;
		line-height: 16px;
	}

	.sidebar-links {
		position: relative;
		z-index: 1;
		display: grid;
		box-sizing: border-box;
		gap: 0;
		height: 139px;
		padding: 7px 0 0;
		border-top: 1px solid var(--border);
		background: var(--panel);
		transform: translateY(1px);
	}

	.resource-link {
		position: relative;
		display: grid;
		grid-template-columns: 32px minmax(0, 1fr);
		gap: 0;
		box-sizing: border-box;
		align-items: center;
		height: 44px;
		min-width: 0;
		border: 0;
		border-radius: 0;
		background: transparent;
		padding: 8px 16px;
		color: var(--text);
		text-align: left;
		text-decoration: none;
	}

	.resource-link::before {
		display: grid;
		place-self: center;
		color: var(--muted-text);
		content: "";
	}

	.package-link::before {
		width: 24px;
		height: 24px;
		box-sizing: border-box;
		border: 1.5px solid currentColor;
		border-radius: 6px;
		background:
			linear-gradient(currentColor, currentColor) 5px 8px / 14px 1.5px no-repeat,
			linear-gradient(currentColor, currentColor) 5px 14px / 14px 1.5px no-repeat;
	}

	.action-link::before {
		position: relative;
		width: 12px;
		height: 12px;
		box-sizing: border-box;
		border: 1.4px solid currentColor;
		border-radius: 3px;
	}

	.action-link::after {
		position: absolute;
		width: 4px;
		height: 4px;
		margin-left: 20px;
		border-top: 1.4px solid var(--muted-text);
		border-right: 1.4px solid var(--muted-text);
		content: "";
		transform: rotate(45deg);
	}

	.docs-link::before {
		width: 12px;
		height: 12px;
		box-sizing: border-box;
		border: 1.4px solid currentColor;
		border-radius: 3px;
		background:
			linear-gradient(currentColor, currentColor) 3px 4px / 6px 1.4px no-repeat,
			linear-gradient(currentColor, currentColor) 3px 7px / 5px 1.4px no-repeat;
	}

	.resource-link:hover {
		background: color-mix(in oklch, var(--text) 5%, transparent);
	}

	.resource-link:nth-child(n + 2) {
		transform: translateY(-1px);
	}

	.resource-link > span {
		display: grid;
		min-width: 0;
		gap: 0;
		line-height: 1.15;
	}

	.resource-link strong {
		font-size: 14px;
		font-weight: 400;
		line-height: 15px;
	}

	.resource-link .muted {
		font-size: 11px;
		line-height: 13px;
	}

	.item-row,
	.kv-row,
	.file-row,
	.package-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		min-width: 0;
	}

	.truncate {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.muted {
		color: var(--muted-text);
		font-size: 12px;
	}

	.chip {
		display: inline-flex;
		align-items: center;
		width: fit-content;
		max-width: 100%;
		min-height: 20px;
		box-sizing: border-box;
		border: 1px solid var(--border);
		border-radius: 999px;
		padding: 0 7px;
		color: var(--muted-text);
		font-size: 11px;
		white-space: nowrap;
	}

	.chip.live,
	.chip.privileged {
		border-color: color-mix(in oklch, var(--text) 42%, transparent);
		background: color-mix(in oklch, var(--text) 9%, transparent);
		color: var(--text);
	}

	.chip.danger {
		border-color: color-mix(in oklch, var(--danger) 32%, transparent);
		color: var(--danger);
	}
`;
