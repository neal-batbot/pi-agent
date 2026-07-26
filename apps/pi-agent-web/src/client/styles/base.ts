import { css } from "lit";

export const baseStyles = css`
	:host {
		--bg: #030303;
		--panel: #050505;
		--surface: #060606;
		--surface-soft: #111111;
		--border: #202020;
		--border-strong: #343434;
		--text: #f0f0f0;
		--muted-text: #a0a0a0;
		--faint: #737373;
		--brand: #8fded4;
		--brand-soft: #092121;
		--danger: #ff8a7a;
		--shadow: 0 18px 50px color-mix(in oklch, #000 34%, transparent);
		--background: var(--bg);
		--foreground: var(--text);
		--card: var(--surface);
		--card-foreground: var(--text);
		--popover: var(--surface);
		--popover-foreground: var(--text);
		--primary: var(--brand);
		--primary-foreground: #031210;
		--secondary: #171717;
		--secondary-foreground: var(--text);
		--muted: #171717;
		--muted-foreground: var(--muted-text);
		--accent: #151515;
		--accent-foreground: var(--brand);
		--destructive: var(--danger);
		--destructive-foreground: #050505;
		--input: var(--border-strong);
		--ring: color-mix(in oklch, var(--text) 44%, transparent);
		display: block;
		height: 100vh;
		background: var(--bg);
		color: var(--text);
		font: 14px/1.43 ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
		-webkit-font-smoothing: antialiased;
		text-rendering: geometricPrecision;
	}

	.shell {
		display: grid;
		grid-template-columns: 224px minmax(0, 1fr);
		height: 100%;
		min-width: 0;
		min-height: 0;
		overflow: hidden;
	}

	.shell.workbench-open {
		grid-template-columns: 224px minmax(0, 1fr);
	}

	.shell.sidebar-collapsed,
	.shell.sidebar-collapsed.workbench-open {
		grid-template-columns: 64px minmax(0, 1fr);
	}

	.shell.sidebar-collapsed .sidebar {
		display: flex;
		width: 64px;
	}

	.shell.sidebar-collapsed .sidebar > .header {
		justify-content: center;
		padding: 13px 14px;
	}

	.shell.sidebar-collapsed .sidebar .chat-title,
	.shell.sidebar-collapsed .sidebar .sidebar-refresh,
	.shell.sidebar-collapsed .sidebar .thread-search,
	.shell.sidebar-collapsed .sidebar .project-form,
	.shell.sidebar-collapsed .sidebar .nav-stack,
	.shell.sidebar-collapsed .sidebar .sidebar-links {
		display: none;
	}

	.sidebar,
	.workbench {
		min-width: 0;
		background: var(--panel);
	}

	button,
	input,
	select {
		font: inherit;
	}

	button {
		border: 1px solid var(--border-strong);
		border-radius: 10px;
		background: var(--surface);
		color: var(--text);
		padding: 7px 10px;
		cursor: pointer;
	}

	button:hover:not(:disabled) {
		background: color-mix(in oklch, var(--text) 9%, transparent);
	}

	button:focus-visible,
	input:focus-visible,
	select:focus-visible,
	a:focus-visible {
		outline: 2px solid var(--ring);
		outline-offset: 2px;
	}

	button:disabled {
		cursor: not-allowed;
		opacity: 0.45;
	}

	button.primary {
		background: var(--brand);
		border-color: var(--brand);
		color: var(--surface);
	}

	button.ghost {
		border-color: transparent;
		background: transparent;
	}

	input,
	select {
		box-sizing: border-box;
		width: 100%;
		border: 1px solid var(--border-strong);
		border-radius: 8px;
		background: var(--surface);
		padding: 8px;
		color: var(--text);
	}
`;
