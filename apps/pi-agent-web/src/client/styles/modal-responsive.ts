import { css } from "lit";

export const modalResponsiveStyles = css`
	.modal-backdrop {
		position: fixed;
		inset: 0;
		z-index: 10;
		display: grid;
		place-items: center;
		background: color-mix(in oklch, #000 52%, transparent);
		padding: 16px;
	}

	.modal {
		display: grid;
		width: min(420px, calc(100vw - 32px));
		gap: 16px;
		box-sizing: border-box;
		border: 1px solid color-mix(in oklch, var(--text) 12%, transparent);
		border-radius: 16px;
		background: var(--panel);
		padding: 28px 32px 24px;
		box-shadow:
			0 0 0 1px color-mix(in oklch, #000 36%, transparent),
			0 24px 70px color-mix(in oklch, #000 58%, transparent);
	}

	.modal h2 {
		color: var(--text);
		font-size: 20px;
		font-weight: 560;
		line-height: 28px;
		text-align: center;
	}

	.modal .muted {
		font-size: 13px;
		line-height: 18px;
		text-align: center;
	}

	.modal input,
	.modal select {
		height: 44px;
		border-color: color-mix(in oklch, var(--text) 13%, transparent);
		border-radius: 12px;
		background: color-mix(in oklch, var(--text) 4%, var(--surface));
		padding: 0 12px;
	}

	.modal-actions {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 10px;
		margin-top: 2px;
	}

	.modal-actions button {
		height: 42px;
		border-radius: 12px;
		font-weight: 520;
	}

	@media (max-width: 1200px) {
		.shell,
		.shell.workbench-open {
			grid-template-columns: 224px minmax(0, 1fr);
		}

		.workbench {
			position: fixed;
			top: 10px;
			right: 10px;
			bottom: 10px;
			z-index: 5;
			width: min(420px, calc(100vw - 244px));
			box-shadow: -18px 0 40px color-mix(in oklch, #000 12%, transparent);
		}

		.shell.sidebar-collapsed .workbench {
			width: min(420px, calc(100vw - 20px));
		}
	}

	@media (max-width: 720px) {
		.shell,
		.shell.sidebar-collapsed,
		.shell.workbench-open {
			grid-template-columns: 1fr;
		}

		.sidebar {
			position: fixed;
			inset: 0 auto 0 0;
			z-index: 8;
			display: flex;
			width: min(224px, calc(100vw - 48px));
			height: 100dvh;
			box-shadow: 24px 0 54px color-mix(in oklch, #000 48%, transparent);
		}

		.shell.sidebar-collapsed .sidebar {
			display: none;
		}

		.shell.sidebar-collapsed .chat-identity.sidebar-hidden {
			display: grid;
		}

		.chat-identity.sidebar-hidden {
			position: relative;
			width: 200px;
			grid-template-columns: 31px minmax(0, 1fr);
			gap: 10px;
		}

		.chat > .header.sidebar-hidden .chat-identity.sidebar-hidden .sidebar-toggle {
			position: absolute;
			inset: 0;
			z-index: 1;
			width: 36px;
			height: 32px;
			opacity: 0;
		}

		.chat-identity.sidebar-hidden .main-mark {
			display: grid;
		}

		.chat-identity.sidebar-hidden .main-chat-title {
			display: grid;
		}

		.chat-identity.sidebar-hidden .main-chat-title .muted {
			display: none;
		}

		.chat > .header {
			padding-right: 12px;
			padding-left: 12px;
		}

		.chat > .header.sidebar-hidden {
			justify-content: space-between;
			padding-left: 16px;
			padding-right: 16px;
		}

		.chat-actions {
			gap: 12px;
		}

		.chat-actions .model-settings {
			display: none;
		}

		.chat-actions .new-chat {
			grid-template-columns: 16px;
			width: 42px;
			height: 34px;
			gap: 0;
			padding: 0;
			overflow: hidden;
			color: transparent;
			font-size: 0;
		}

		.chat-actions .new-chat::before {
			color: color-mix(in oklch, var(--text) 82%, transparent);
		}

		.shell.workbench-open .agent-host pi-chat-panel,
		.shell.sidebar-collapsed.workbench-open .agent-host pi-chat-panel {
			max-width: 980px;
			margin-right: auto;
			margin-left: auto;
		}

		.agent-host pi-chat-panel [class~="max-w-3xl"][class~="mx-auto"][class~="px-2"] {
			width: calc(100% - 24px);
			max-width: 366px;
		}

		.agent-host pi-chat-panel [class~="max-w-3xl"][class~="mx-auto"][class~="p-4"] {
			width: calc(100% - 24px);
			max-width: 366px;
		}

		.empty-host .overview-grid {
			width: 332px;
			max-width: calc(100% - 48px);
			grid-template-columns: repeat(2, 161px);
		}

		.empty-host .overview-grid .overview-card:nth-child(n + 3) {
			display: none;
		}

		.empty {
			width: calc(100% - 24px);
			max-width: 366px;
			margin-top: 218px;
		}

		.empty h2 {
			font-size: 28px;
			line-height: 32px;
		}

		.composer-preview-shell {
			height: 148px;
			grid-template-rows: 100px 36px;
		}

		.composer-preview {
			height: 100px;
		}

		.composer-preview button {
			transform: translateY(18px);
		}

		.workbench {
			top: 0;
			right: 0;
			bottom: 0;
			width: 100vw;
			border-radius: 0;
		}
	}
`;
