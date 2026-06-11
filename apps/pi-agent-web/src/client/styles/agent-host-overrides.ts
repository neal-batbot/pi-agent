import { css } from "lit";

export const agentHostOverrideStyles = css`
	pi-chat-panel {
		display: block;
		height: 100%;
		min-height: 0;
		overflow: hidden;
	}

	.agent-host {
		background: var(--bg);
	}

	.agent-host pi-chat-panel {
		max-width: 980px;
		margin: 0 auto;
	}

	.shell.workbench-open .agent-host pi-chat-panel {
		max-width: min(980px, calc(100vw - 224px - 490px));
		margin-right: 464px;
		margin-left: auto;
	}

	.shell.sidebar-collapsed.workbench-open .agent-host pi-chat-panel {
		max-width: min(980px, calc(100vw - 64px - 490px));
	}

	.agent-host pi-chat-panel [class~="max-w-3xl"][class~="mx-auto"][class~="px-2"] {
		position: relative;
		width: min(768px, 100%);
		max-width: 768px;
		margin-right: auto;
		margin-left: auto;
		padding-right: 0;
		padding-left: 0;
		box-sizing: border-box;
	}

	.agent-host pi-chat-panel [class~="max-w-3xl"][class~="mx-auto"][class~="p-4"] {
		width: min(768px, 100%);
		max-width: 768px;
		margin-right: auto;
		margin-left: auto;
		padding-right: 0;
		padding-left: 0;
		box-sizing: border-box;
	}

	.agent-host pi-chat-panel .shrink-0 {
		padding-bottom: 0;
	}

	.agent-host message-editor {
		display: block;
		height: 120px;
	}

	.agent-host message-editor > .bg-card {
		box-sizing: border-box;
		height: 76px;
		border: 1px solid color-mix(in oklch, var(--brand) 46%, transparent);
		border-radius: 16px;
		box-shadow:
			0 0 0 1px color-mix(in oklch, var(--brand) 10%, transparent),
			0 16px 36px color-mix(in oklch, #000 32%, transparent);
		overflow: visible;
		transition:
			border-color 180ms ease,
			box-shadow 180ms ease;
	}

	.agent-host message-editor > .bg-card:focus-within {
		border-color: color-mix(in oklch, var(--brand) 56%, transparent);
		box-shadow:
			0 0 0 1px color-mix(in oklch, var(--brand) 18%, transparent),
			0 18px 42px color-mix(in oklch, #000 38%, transparent);
	}

	.agent-host message-editor textarea {
		height: 72px !important;
		min-height: 72px;
		max-height: 72px !important;
		padding: 25px 58px 17px;
		line-height: 22px;
	}

	.agent-host message-editor > .bg-card > .px-2.pb-2.flex.items-center.justify-between {
		position: absolute;
		right: 16px;
		bottom: -46px;
		left: 16px;
		display: flex;
		align-items: center;
		justify-content: space-between;
		height: 40px;
		padding: 0;
		pointer-events: none;
	}

	.agent-host message-editor > .bg-card > .px-2.pb-2.flex.items-center.justify-between button {
		pointer-events: auto;
	}

	.agent-host message-editor > .bg-card > .px-2.pb-2.flex.items-center.justify-between > div:first-child,
	.agent-host message-editor > .bg-card > div:last-child > div:first-child {
		display: none;
	}

	.agent-host message-editor > .bg-card > .px-2.pb-2.flex.items-center.justify-between > div:last-child,
	.agent-host message-editor > .bg-card > div:last-child > div:last-child {
		display: flex;
		align-items: center;
		justify-content: space-between;
		width: 100%;
	}

	.agent-host message-editor button {
		border: 0;
		border-radius: 6px;
		background: transparent;
		color: var(--text);
	}

	.agent-host message-editor button:hover:not(:disabled) {
		background: color-mix(in oklch, var(--text) 6%, transparent);
		color: var(--text);
	}

	.agent-host message-editor button[class~="h-8"]:not([class~="w-8"]) {
		height: 36px;
		border: 0;
		border-radius: 6px;
		background: transparent;
		padding: 0 14px;
		color: var(--text);
		font-size: 14px;
	}

	.agent-host message-editor button[class~="w-8"] {
		width: 40px;
		height: 40px;
		border-radius: 999px;
		background: color-mix(in oklch, var(--text) 13%, transparent);
		color: var(--muted-text);
	}

	.agent-host pi-chat-panel [class~="text-xs"][class~="text-muted-foreground"][class~="h-5"] {
		display: none;
		pointer-events: none;
	}

	.agent-host assistant-message > div > .px-4.mt-2.text-xs.text-muted-foreground {
		display: none;
	}

	.user-message-container {
		max-width: min(68ch, 100%);
		border: 1px solid color-mix(in oklch, var(--brand) 18%, var(--border));
		background: color-mix(in oklch, var(--brand-soft) 54%, var(--surface));
		box-shadow: none;
		backdrop-filter: none;
	}

	.markdown-content code:not(.hljs) {
		border: 1px solid color-mix(in oklch, var(--text) 9%, var(--border));
		background: color-mix(in oklch, var(--text) 8%, var(--surface));
		color: var(--text);
	}

	.markdown-content pre,
	code-block pre {
		background: var(--surface-soft);
	}
`;
