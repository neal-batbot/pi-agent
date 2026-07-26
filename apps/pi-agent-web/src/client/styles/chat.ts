import { css } from "lit";

export const chatStyles = css`
	.chat {
		display: grid;
		grid-template-rows: 64px minmax(0, 1fr);
		min-width: 0;
		min-height: 0;
		background: var(--surface);
	}

	.chat-title {
		display: grid;
		min-width: 0;
	}

	.main-chat-title {
		display: grid;
		min-width: 0;
		gap: 1px;
	}

	.main-chat-title h2 {
		max-width: 260px;
		font-size: 14px;
		font-weight: 620;
		line-height: 18px;
	}

	.main-chat-title .muted {
		max-width: 260px;
		font-size: 12px;
		line-height: 14px;
	}

	.chat-identity {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		align-items: center;
		gap: 10px;
		min-width: 0;
	}

	.chat-identity:not(.sidebar-hidden) {
		display: grid;
		width: 200px;
		height: 32px;
	}

	.chat-identity.sidebar-hidden {
		grid-template-columns: 36px auto minmax(0, 1fr);
	}

	.chat-identity:not(.sidebar-hidden) .main-chat-title .muted {
		display: none;
	}

	.chat-identity:not(.sidebar-hidden) .main-chat-title h2 {
		font-weight: 640;
	}

	.shell.sidebar-collapsed .chat-identity.sidebar-hidden {
		display: none;
	}

	.sidebar-toggle {
		display: grid;
		flex: 0 0 36px;
		width: 32px;
		height: 32px;
		place-items: center;
		border: 0;
		background: transparent;
		color: var(--muted-text);
		padding: 0;
	}

	.sidebar-toggle:hover {
		background: color-mix(in oklch, var(--text) 5%, transparent);
		color: var(--text);
	}

	.hamburger {
		display: grid;
		width: 16px;
		height: 16px;
		align-content: center;
		gap: 3px;
	}

	.hamburger span {
		display: block;
		height: 1px;
		border-radius: 999px;
		background: currentColor;
	}

	.main-mark {
		display: grid;
		width: auto;
		min-width: 31px;
		height: 32px;
		place-items: center;
		border: 0;
		border-radius: 0;
		background: transparent;
		color: var(--text);
		font-size: 22px;
		font-weight: 720;
		line-height: 1;
	}

	.chat-actions {
		display: flex;
		align-items: center;
		gap: 12px;
	}

	.chat > .header {
		justify-content: space-between;
		padding-right: 24px;
		padding-left: 24px;
		background: var(--bg);
		border-bottom-color: color-mix(in oklch, var(--border) 62%, transparent);
	}

	.chat > .header.sidebar-hidden {
		justify-content: flex-end;
		padding-left: 24px;
	}

	.chat > .header.sidebar-hidden .sidebar-toggle {
		width: 36px;
		height: 36px;
		border-radius: 8px;
	}

	.chat-actions button {
		height: 32px;
		border-color: transparent;
		background: transparent;
		color: var(--muted-text);
	}

	.chat-actions .new-chat {
		display: inline-grid;
		grid-template-columns: 16px auto;
		align-items: center;
		justify-content: center;
		gap: 8px;
		width: 122px;
		height: 38px;
		border-color: color-mix(in oklch, var(--brand) 22%, transparent);
		border-radius: 999px;
		background: color-mix(in oklch, var(--brand) 10%, transparent);
		color: color-mix(in oklch, var(--text) 82%, transparent);
		padding: 8px 14px;
		font-weight: 500;
	}

	.chat-actions .new-chat::before {
		display: block;
		width: 16px;
		height: 16px;
		color: currentColor;
		content: "";
		background:
			linear-gradient(currentColor, currentColor) center / 12px 1.5px no-repeat,
			linear-gradient(currentColor, currentColor) center / 1.5px 12px no-repeat;
	}

	.chat-actions .model-settings {
		width: 71px;
		height: 38px;
		border-color: color-mix(in oklch, var(--brand) 20%, transparent);
		border-radius: 999px;
		background: transparent;
		color: color-mix(in oklch, var(--text) 70%, transparent);
		padding: 8px 13px;
		font-weight: 500;
	}

	.chat-actions .model-settings:hover:not(:disabled) {
		border-color: color-mix(in oklch, var(--brand) 38%, transparent);
		background: color-mix(in oklch, var(--brand) 8%, transparent);
		color: var(--text);
	}

	.chat-actions .new-chat:hover:not(:disabled) {
		border-color: color-mix(in oklch, var(--brand) 42%, transparent);
		background: color-mix(in oklch, var(--brand) 16%, transparent);
		color: var(--text);
	}

	.chat-actions .workbench-trigger {
		display: grid;
		width: 36px;
		place-items: center;
		border: 0;
		padding: 0;
		border-radius: 6px;
	}

	.dot-menu {
		display: inline-grid;
		width: 14px;
		grid-template-columns: repeat(3, 3px);
		gap: 2.5px;
		align-items: center;
		justify-content: center;
	}

	.dot-menu span {
		width: 3px;
		height: 3px;
		border-radius: 999px;
		background: currentColor;
	}

	.chat-actions button:hover:not(:disabled) {
		background: color-mix(in oklch, var(--text) 5%, transparent);
		color: var(--text);
	}

	.agent-host,
	agent-interface,
`;
