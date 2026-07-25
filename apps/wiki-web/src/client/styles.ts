import { css } from "lit";

/**
 * One dark theme, defined once.
 *
 * Components render into the light DOM (no shadow roots) so these variables and
 * rules apply everywhere and the browser's find-in-page still works across the
 * transcript — which matters when the answer is a wall of register names.
 */
export const themeStyles = css`
	:root,
	wiki-app {
		--bg: #0b0d10;
		--bg-raised: #12151a;
		--bg-inset: #0e1116;
		--border: #232830;
		--border-strong: #333a45;
		--text: #e6e9ee;
		--text-dim: #9aa4b2;
		--text-faint: #6b7480;
		--brand: #7fd4c1;
		--brand-dim: #2f5c53;
		--warn: #e0b341;
		--danger: #e06c75;
		--ok: #7fd4c1;
		--radius: 8px;
		--mono: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
	}

	body {
		margin: 0;
		background: var(--bg);
		color: var(--text);
		font: 14px/1.6 system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
	}

	button {
		font: inherit;
		color: inherit;
		background: transparent;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		padding: 6px 12px;
		cursor: pointer;
	}

	button:hover:not(:disabled) {
		border-color: var(--border-strong);
		background: var(--bg-raised);
	}

	button:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}

	button.primary {
		background: var(--brand-dim);
		border-color: var(--brand-dim);
		color: var(--text);
	}

	code,
	pre {
		font-family: var(--mono);
		font-size: 12.5px;
	}
`;

export const shellStyles = css`
	wiki-app {
		display: grid;
		grid-template-rows: auto 1fr;
		height: 100vh;
		overflow: hidden;
	}

	.topbar {
		display: flex;
		align-items: center;
		gap: 16px;
		padding: 10px 16px;
		border-bottom: 1px solid var(--border);
		background: var(--bg-raised);
	}

	.topbar .brand {
		font-weight: 600;
		letter-spacing: 0.01em;
	}

	.topbar nav {
		display: flex;
		gap: 4px;
	}

	.topbar nav button[aria-current="page"] {
		border-color: var(--brand-dim);
		color: var(--brand);
	}

	.topbar .spacer {
		flex: 1;
	}

	.topbar .meta {
		color: var(--text-faint);
		font-size: 12px;
		font-family: var(--mono);
	}

	.workspace {
		display: grid;
		grid-template-columns: 240px minmax(0, 1fr);
		min-height: 0;
	}

	.sidebar {
		border-right: 1px solid var(--border);
		display: flex;
		flex-direction: column;
		min-height: 0;
	}

	.sidebar header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 10px 12px;
		border-bottom: 1px solid var(--border);
	}

	.sidebar ul {
		list-style: none;
		margin: 0;
		padding: 4px;
		overflow-y: auto;
		flex: 1;
	}

	.sidebar li button {
		width: 100%;
		text-align: left;
		border-color: transparent;
		display: block;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.sidebar li button[aria-current="true"] {
		background: var(--bg-raised);
		border-color: var(--border);
	}

	.empty {
		color: var(--text-faint);
		padding: 24px;
		text-align: center;
	}
`;

export const chatStyles = css`
	wiki-chat {
		display: grid;
		/* The evidence panel is a sibling column, not an overlay: it must be
		   readable next to the claim it supports, and it collapses rather than
		   permanently squeezing the transcript. */
		grid-template-columns: minmax(0, 1fr) auto;
		min-height: 0;
		height: 100%;
	}

	.thread {
		display: flex;
		flex-direction: column;
		min-height: 0;
	}

	.transcript {
		flex: 1;
		overflow-y: auto;
		padding: 16px 20px 8px;
		display: flex;
		flex-direction: column;
		gap: 14px;
	}

	.message {
		max-width: 72ch;
	}

	.message.user {
		align-self: flex-end;
		background: var(--bg-raised);
		border: 1px solid var(--border);
		border-radius: var(--radius);
		padding: 8px 12px;
		white-space: pre-wrap;
	}

	.message.assistant {
		white-space: pre-wrap;
	}

	.composer {
		border-top: 1px solid var(--border);
		padding: 10px 20px 14px;
		display: flex;
		gap: 8px;
		align-items: flex-end;
	}

	.composer textarea {
		flex: 1;
		resize: none;
		min-height: 44px;
		max-height: 180px;
		background: var(--bg-inset);
		color: var(--text);
		border: 1px solid var(--border);
		border-radius: var(--radius);
		padding: 10px 12px;
		font: inherit;
	}

	.target-bar {
		display: flex;
		align-items: center;
		gap: 10px;
		flex-wrap: wrap;
		padding: 8px 20px;
		border-bottom: 1px solid var(--border);
		font-size: 12.5px;
		color: var(--text-dim);
	}

	.target-bar .chip {
		font-family: var(--mono);
		border: 1px solid var(--border);
		border-radius: 999px;
		padding: 2px 10px;
	}

	.target-bar .chip.unconfirmed {
		border-color: var(--warn);
		color: var(--warn);
	}

	.tool-strip {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}

	.tool-card {
		border: 1px solid var(--border);
		border-radius: 999px;
		padding: 2px 10px;
		font-size: 12px;
		font-family: var(--mono);
		color: var(--text-dim);
	}

	.tool-card.running {
		border-color: var(--brand-dim);
		color: var(--brand);
	}

	.tool-card.failed {
		border-color: var(--danger);
		color: var(--danger);
	}

	.banner {
		border: 1px solid var(--warn);
		border-left-width: 3px;
		border-radius: var(--radius);
		padding: 10px 14px;
		background: color-mix(in srgb, var(--warn) 8%, transparent);
	}

	.banner h4 {
		margin: 0 0 6px;
		font-size: 13px;
		color: var(--warn);
	}

	.banner ul {
		margin: 6px 0 0;
		padding-left: 18px;
		font-family: var(--mono);
		font-size: 12px;
	}

	.banner.error {
		border-color: var(--danger);
		background: color-mix(in srgb, var(--danger) 8%, transparent);
	}

	.banner.error h4 {
		color: var(--danger);
	}

	.feedback {
		display: flex;
		gap: 6px;
		align-items: center;
		color: var(--text-faint);
		font-size: 12px;
	}
`;

export const evidenceStyles = css`
	wiki-evidence-panel {
		display: block;
		border-left: 1px solid var(--border);
		background: var(--bg-inset);
		width: 380px;
		overflow-y: auto;
	}

	wiki-evidence-panel[collapsed] {
		width: 44px;
		overflow: hidden;
	}

	wiki-evidence-panel header {
		position: sticky;
		top: 0;
		background: var(--bg-inset);
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 10px 12px;
		border-bottom: 1px solid var(--border);
	}

	wiki-evidence-panel h3 {
		margin: 0;
		font-size: 13px;
		font-weight: 600;
	}

	.citation {
		border-bottom: 1px solid var(--border);
		padding: 10px 12px;
	}

	.citation .source-type {
		display: inline-block;
		font-size: 11px;
		font-family: var(--mono);
		border: 1px solid var(--border-strong);
		border-radius: 999px;
		padding: 1px 8px;
		color: var(--text-dim);
	}

	.citation .path {
		font-family: var(--mono);
		font-size: 11.5px;
		color: var(--text-dim);
		word-break: break-all;
		margin: 6px 0;
	}

	.citation pre {
		margin: 6px 0 0;
		padding: 8px 10px;
		background: var(--bg);
		border: 1px solid var(--border);
		border-radius: 6px;
		white-space: pre-wrap;
		word-break: break-word;
		max-height: 260px;
		overflow: auto;
	}

	.citation .stale {
		color: var(--danger);
		font-size: 12px;
	}
`;

export const wikiStyles = css`
	wiki-browser {
		display: grid;
		grid-template-columns: 260px minmax(0, 1fr);
		min-height: 0;
		height: 100%;
	}

	wiki-browser .pages {
		border-right: 1px solid var(--border);
		overflow-y: auto;
		padding: 8px;
	}

	wiki-browser .pages input {
		width: 100%;
		box-sizing: border-box;
		background: var(--bg-inset);
		color: var(--text);
		border: 1px solid var(--border);
		border-radius: var(--radius);
		padding: 7px 10px;
		font: inherit;
		margin-bottom: 8px;
	}

	wiki-browser .page {
		overflow-y: auto;
		padding: 20px 28px;
	}

	wiki-browser .page pre {
		white-space: pre-wrap;
		word-break: break-word;
	}

	wiki-browser .page .sources {
		margin-top: 24px;
		padding-top: 12px;
		border-top: 1px solid var(--border);
		color: var(--text-faint);
		font-size: 12px;
		font-family: var(--mono);
	}

	wiki-browser .hit {
		padding: 6px 8px;
		border-radius: 6px;
		cursor: pointer;
	}

	wiki-browser .hit:hover {
		background: var(--bg-raised);
	}

	wiki-browser .hit .heading {
		font-size: 12px;
		color: var(--text-dim);
	}

	wiki-browser .hit .snippet {
		font-size: 11.5px;
		color: var(--text-faint);
		display: -webkit-box;
		-webkit-line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
`;
