import type { Model } from "@earendil-works/pi-ai";
import "@earendil-works/pi-web-ui";
import {
	AppStorage,
	CustomProvidersStore,
	IndexedDBStorageBackend,
	ModelSelector,
	ProviderKeysStore,
	SessionsStore,
	SettingsStore,
	setAppStorage,
} from "@earendil-works/pi-web-ui";
import { css, html, LitElement, type TemplateResult } from "lit";
import "../../../../packages/web-ui/dist/app.css";
import webUiCssUrl from "../../../../packages/web-ui/dist/app.css?url";
import type {
	DaemonEvent,
	ExtensionUiRequest,
	InstalledPackage,
	ModelSummary,
	PackageActionResult,
	PackageCatalogMetadata,
	PackageJob,
	PackageScope,
	PackageSummary,
	PackageType,
	PluginManifest,
	PluginManifestDiagnostic,
	Project,
	RuntimeResourceSummary,
	RuntimeResourcesResponse,
	SessionSummary,
	WorkbenchEvent,
	Workspace,
	WorkspaceGitDiff,
} from "../shared/types.js";
import { api } from "./api.js";
import { renderExtensionRequestDialog } from "./components/extension-request-dialog.js";
import { renderPackageMarketPanel } from "./components/package-market-panel.js";
import { renderProjectNavigation } from "./components/project-nav.js";
import "./components/session-host.js";
import {
	renderWorkbenchDrawer,
	type WorkbenchPanel,
	type WorkspaceFileEntry,
	type WorkspaceGitStatus,
} from "./components/workbench-drawer.js";
import { respondExtensionUiRequest as postExtensionUiResponse } from "./extension-ui-client.js";
import { configuredModelProviders, firstConfiguredModelKey, modelSummaryKey } from "./model-selection.js";
import {
	cancelPackageJobRequest,
	type PackageActionEnvelope,
	reloadPackageResourcesRequest,
} from "./package-api-client.js";
import { recordPackageActionState, recordPackageJobState } from "./package-client-state.js";
import { getPackageResourceRefreshReason } from "./package-job-outcome.js";
import {
	EMPTY_RUNTIME_RESOURCES,
	loadInstalledPackagesForPanel,
	loadPackageCatalogForPanel,
	loadPackageDetailsForPanel,
	loadPackageJobsForPanel,
	loadRuntimeResourcesForPanel,
} from "./package-loading-client.js";
import {
	installPackageFromPanel,
	removePackageFromPanel,
	setPackageEnabledFromPanel,
	updatePackageFromPanel,
} from "./package-mutation-client.js";
import { trackPackageOperationRequest } from "./package-operation-client.js";
import { changePackagePage, changePackageQuery, changePackageScope, changePackageType } from "./package-panel-state.js";
import {
	createProjectRequest,
	deleteProjectRequest,
	projectDeleteTrustText,
	shouldClearShellForDeletedProject,
} from "./project-client.js";
import { applyRemoteDaemonEventState } from "./remote-daemon-event-state.js";
import type { RemotePiAgentSession } from "./remote-session.js";
import type { RuntimeResourceActionKind } from "./runtime-resource-actions.js";
import {
	preferredSession,
	preferredWorkspace,
	startProjectSelection,
	startSessionSelection,
	startWorkspaceSelection,
} from "./selection-state.js";
import { runSessionActionRequest, type SessionAction } from "./session-actions.js";
import {
	applyInterruptedRunResumed,
	createSessionRequest,
	resumeInterruptedRunRequest,
	resumeInterruptedRunTrustText,
} from "./session-lifecycle-client.js";
import { SessionLoadController, type SessionLoadToken } from "./session-load-controller.js";
import { loadSelectedRemoteSession } from "./session-selection-client.js";
import {
	loadProjectWorkspacesRequest,
	loadShellBootstrapRequest,
	loadWorkspaceSessionsRequest,
} from "./shell-api-client.js";
import { type PersistedSelection, readPersistedSelection, writePersistedSelection } from "./shell-state.js";
import "./tool-renderers/file-operation-renderers.js";
import { applyWorkbenchActionResult, type WorkbenchActionResult } from "./workbench-action-state.js";
import {
	loadWorkspaceActivityRequest,
	loadWorkspaceFilesRequest,
	loadWorkspaceGitDiffRequest,
	loadWorkspaceGitStatusRequest,
} from "./workbench-api-client.js";
import {
	createClientErrorWorkbenchEvent,
	mergeWorkbenchEvents,
	persistClientWorkbenchEvent,
} from "./workbench-audit.js";
import {
	runRuntimeResourceFromWorkbench,
	runTrustedPluginActionFromWorkbench,
	viewPluginPanelFromWorkbench,
} from "./workbench-command-client.js";
import { type ActivityFilter, getActivityEvents, getTerminalEvents } from "./workbench-event-view.js";
import { filterWorkbenchEvents } from "./workbench-filter.js";

function initializeWebUiStorage(): void {
	const settings = new SettingsStore();
	const providerKeys = new ProviderKeysStore();
	const sessions = new SessionsStore();
	const customProviders = new CustomProvidersStore();
	const backend = new IndexedDBStorageBackend({
		dbName: "pi-agent-web",
		version: 1,
		stores: [
			settings.getConfig(),
			SessionsStore.getMetadataConfig(),
			providerKeys.getConfig(),
			customProviders.getConfig(),
			sessions.getConfig(),
		],
	});
	settings.setBackend(backend);
	providerKeys.setBackend(backend);
	sessions.setBackend(backend);
	customProviders.setBackend(backend);
	setAppStorage(new AppStorage(settings, providerKeys, sessions, customProviders, backend));
}

initializeWebUiStorage();

const SIDEBAR_COLLAPSED_STORAGE_KEY = "pi-agent-web:sidebar-collapsed";
const MOBILE_SIDEBAR_OPEN_STORAGE_KEY = "pi-agent-web:mobile-sidebar-open";
const MOBILE_SIDEBAR_QUERY = "(max-width: 720px)";
const WEB_UI_DIALOG_STYLE_ID = "pi-agent-web-web-ui-dialog-styles";

function isMobileShellViewport(): boolean {
	return window.matchMedia(MOBILE_SIDEBAR_QUERY).matches;
}

function readSidebarCollapsedPreference(): boolean {
	if (isMobileShellViewport()) {
		return window.localStorage.getItem(MOBILE_SIDEBAR_OPEN_STORAGE_KEY) !== "true";
	}
	return window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === "true";
}

function writeSidebarCollapsedPreference(collapsed: boolean): void {
	if (isMobileShellViewport()) {
		window.localStorage.setItem(MOBILE_SIDEBAR_OPEN_STORAGE_KEY, collapsed ? "false" : "true");
		return;
	}
	window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, collapsed ? "true" : "false");
}

function isEditableElement(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	return target.isContentEditable;
}

function ensureWebUiDialogStyles(): void {
	if (document.getElementById(WEB_UI_DIALOG_STYLE_ID)) return;
	const style = document.createElement("style");
	style.id = WEB_UI_DIALOG_STYLE_ID;
	style.textContent = `
agent-model-selector {
	position: relative;
	z-index: 2147483000;
	color: #f0f0f0;
	font: 14px/1.43 ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
}

agent-model-selector > .fixed.inset-0 {
	position: fixed;
	inset: 0;
	z-index: 2147483000;
	background: color-mix(in oklch, #000 52%, transparent);
	backdrop-filter: blur(4px);
}

agent-model-selector > .fixed.inset-0 > .fixed {
	position: fixed;
	z-index: 2147483001;
	overflow: hidden;
	border: 1px solid color-mix(in oklch, #f0f0f0 12%, transparent);
	border-radius: 16px;
	background: #050505;
	box-shadow:
		0 0 0 1px color-mix(in oklch, #000 36%, transparent),
		0 24px 70px color-mix(in oklch, #000 58%, transparent);
}
`;
	document.head.appendChild(style);
}

class PiAgentWebApp extends LitElement {
	static styles = css`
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

		.sidebar-refresh:hover {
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

		.thread-action:hover {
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

	private projects: Project[] = [];
	private workspaces: Workspace[] = [];
	private sessions: SessionSummary[] = [];
	private files: WorkspaceFileEntry[] = [];
	private git: WorkspaceGitStatus | undefined;
	private diff: WorkspaceGitDiff | undefined;
	private models: ModelSummary[] = [];
	private plugins: PluginManifest[] = [];
	private pluginDiagnostics: PluginManifestDiagnostic[] = [];
	private events: DaemonEvent[] = [];
	private workbenchActivityEvents: WorkbenchEvent[] = [];
	private packages: PackageSummary[] = [];
	private installedPackages: InstalledPackage[] = [];
	private packageJobs: PackageJob[] = [];
	private runtimeResources: RuntimeResourcesResponse = EMPTY_RUNTIME_RESOURCES;
	private extensionUiRequest: ExtensionUiRequest | undefined;
	private extensionUiValue = "";
	private remoteSession: RemotePiAgentSession | undefined;
	private unsubscribeRemoteDaemon: (() => void) | undefined;
	private sessionLoadController = new SessionLoadController();
	private sessionHydrating = false;
	private selectedProjectId = "";
	private selectedWorkspaceId = "";
	private selectedSessionId = "";
	private projectPath = "";
	private projectComposerOpen = false;
	private selectedModelKey = "";
	private selectedDiffPath = "";
	private interruptedPrompt = "";
	private packageQuery = "";
	private sidebarQuery = "";
	private packageType: PackageType | "all" = "all";
	private packagePage = 1;
	private packageScope: PackageScope = "project";
	private workbenchPanel: WorkbenchPanel = "overview";
	private activityFilter: ActivityFilter = "all";
	private sidebarCollapsed = readSidebarCollapsedPreference();
	private workbenchOpen = false;
	private error = "";
	private packageError = "";
	private packageStateRefreshReason = "";
	private packageCatalog: PackageCatalogMetadata | undefined;
	private selectedPackage: PackageSummary | undefined;
	private packageDetailLoading = false;
	private packageLoading = false;
	private resourcesError = "";
	private resourcesLoading = false;
	private mobileSidebarMediaQuery: MediaQueryList | undefined;

	override connectedCallback(): void {
		super.connectedCallback();
		ensureWebUiDialogStyles();
		window.addEventListener("keydown", this.handleGlobalKeydown);
		window.addEventListener("resize", this.handleSidebarViewportChange);
		this.mobileSidebarMediaQuery = window.matchMedia(MOBILE_SIDEBAR_QUERY);
		this.mobileSidebarMediaQuery.addEventListener("change", this.handleSidebarViewportChange);
		this.sidebarCollapsed = readSidebarCollapsedPreference();
		void this.loadInitial();
	}

	override disconnectedCallback(): void {
		window.removeEventListener("keydown", this.handleGlobalKeydown);
		window.removeEventListener("resize", this.handleSidebarViewportChange);
		this.mobileSidebarMediaQuery?.removeEventListener("change", this.handleSidebarViewportChange);
		this.mobileSidebarMediaQuery = undefined;
		this.closeRemoteSession();
		super.disconnectedCallback();
	}

	private handleSidebarViewportChange = (): void => {
		const collapsed = readSidebarCollapsedPreference();
		if (this.sidebarCollapsed === collapsed) return;
		this.sidebarCollapsed = collapsed;
		this.requestUpdate();
	};

	private handleGlobalKeydown = (event: KeyboardEvent): void => {
		if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
		const target = event.target;
		if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || isEditableElement(target)) {
			return;
		}
		event.preventDefault();
		if (this.sidebarCollapsed) {
			this.sidebarCollapsed = false;
			writeSidebarCollapsedPreference(false);
			this.requestUpdate();
			void this.updateComplete.then(() =>
				this.renderRoot.querySelector<HTMLInputElement>('input[aria-label="Search threads"]')?.focus(),
			);
			return;
		}
		this.renderRoot.querySelector<HTMLInputElement>('input[aria-label="Search threads"]')?.focus();
	};

	private toggleSidebar = (): void => {
		this.sidebarCollapsed = !this.sidebarCollapsed;
		writeSidebarCollapsedPreference(this.sidebarCollapsed);
		this.requestUpdate();
	};

	private get selectedWorkspace(): Workspace | undefined {
		return this.workspaces.find((workspace) => workspace.id === this.selectedWorkspaceId);
	}

	private get selectedSession(): SessionSummary | undefined {
		return this.sessions.find((session) => session.id === this.selectedSessionId);
	}

	private get selectedSessionStatus(): SessionSummary["status"] {
		return this.remoteSession?.status || this.selectedSession?.status || "idle";
	}

	private get changedFileCount(): number {
		return this.diff?.files.length ?? this.git?.lines.filter((line) => !line.startsWith("## ")).length ?? 0;
	}

	private closeRemoteSession(): void {
		this.unsubscribeRemoteDaemon?.();
		this.unsubscribeRemoteDaemon = undefined;
		this.remoteSession?.close();
		this.remoteSession = undefined;
	}

	private invalidateSessionLoad(): number {
		return this.sessionLoadController.begin();
	}

	private isCurrentSessionLoad(loadToken: SessionLoadToken): boolean {
		return this.sessionLoadController.isCurrent(loadToken);
	}

	private persistSelection(): void {
		writePersistedSelection({
			projectId: this.selectedProjectId,
			workspaceId: this.selectedWorkspaceId,
			sessionId: this.selectedSessionId,
		});
	}

	private async loadInitial(): Promise<void> {
		try {
			const { projects, pluginManifestResponse, models } = await loadShellBootstrapRequest();
			this.projects = projects;
			this.plugins = pluginManifestResponse.plugins;
			this.pluginDiagnostics = pluginManifestResponse.diagnostics ?? [];
			this.models = models;
			this.selectedModelKey = firstConfiguredModelKey(models, this.selectedModelKey);
			const persisted = readPersistedSelection();
			const project = projects.find((candidate) => candidate.id === persisted.projectId) || projects[0];
			if (project) await this.selectProject(project.id, persisted);
			if (this.selectedWorkspaceId) await this.loadInstalledPackages();
			await this.loadPackageJobs();
			this.error = "";
		} catch (error) {
			this.error = error instanceof Error ? error.message : String(error);
		}
		this.requestUpdate();
	}

	private async createProject(): Promise<void> {
		const result = await createProjectRequest({ path: this.projectPath });
		if (result.status === "skipped") return;
		if (result.status === "failed") {
			this.error = result.message;
			this.projectComposerOpen = true;
			this.requestUpdate();
			return;
		}
		this.projectPath = "";
		this.projectComposerOpen = false;
		await this.loadInitial();
	}

	private async deleteProject(projectId: string): Promise<void> {
		const project = this.projects.find((candidate) => candidate.id === projectId);
		if (!project) return;
		if (!window.confirm(projectDeleteTrustText(project))) {
			return;
		}
		const result = await deleteProjectRequest({ projectId });
		if (result.status === "failed") {
			this.error = result.message;
			this.requestUpdate();
			return;
		}
		if (shouldClearShellForDeletedProject(this.selectedProjectId, projectId)) {
			this.invalidateSessionLoad();
			this.sessionHydrating = false;
			this.selectedProjectId = "";
			this.selectedWorkspaceId = "";
			this.selectedSessionId = "";
			this.interruptedPrompt = "";
			this.sessions = [];
			this.workspaces = [];
			this.closeRemoteSession();
		}
		await this.loadInitial();
	}

	private async selectProject(projectId: string, preferred: PersistedSelection = {}): Promise<void> {
		const loadToken = this.invalidateSessionLoad();
		const selection = startProjectSelection(projectId);
		this.sessionHydrating = selection.sessionHydrating;
		this.selectedProjectId = selection.selectedProjectId;
		this.selectedSessionId = selection.selectedSessionId;
		this.interruptedPrompt = selection.interruptedPrompt;
		this.closeRemoteSession();
		this.requestUpdate();
		try {
			const workspaces = await loadProjectWorkspacesRequest({ projectId });
			if (!this.isCurrentSessionLoad(loadToken)) return;
			this.workspaces = workspaces;
			this.sessions = [];
			this.files = [];
			this.git = undefined;
			this.diff = undefined;
			this.runtimeResources = EMPTY_RUNTIME_RESOURCES;
			const workspace = preferredWorkspace(workspaces, preferred);
			if (workspace) {
				await this.selectWorkspace(workspace.id, preferred);
				return;
			}
			this.sessionHydrating = false;
			this.persistSelection();
		} catch (error) {
			if (!this.isCurrentSessionLoad(loadToken)) return;
			this.error = error instanceof Error ? error.message : String(error);
			this.sessionHydrating = false;
			this.requestUpdate();
		}
	}

	private async selectWorkspace(workspaceId: string, preferred: PersistedSelection = {}): Promise<void> {
		const loadToken = this.invalidateSessionLoad();
		const selection = startWorkspaceSelection(workspaceId);
		this.sessionHydrating = selection.sessionHydrating;
		this.selectedSessionId = selection.selectedSessionId;
		this.interruptedPrompt = selection.interruptedPrompt;
		this.selectedWorkspaceId = selection.selectedWorkspaceId;
		this.closeRemoteSession();
		this.requestUpdate();
		try {
			const sessions = await loadWorkspaceSessionsRequest({ workspaceId });
			if (!this.isCurrentSessionLoad(loadToken)) return;
			this.sessions = sessions;
			await this.loadWorkspaceWorkbenchData(workspaceId, loadToken);
			await this.loadInstalledPackages();
			await this.loadPackageJobs();
			await this.loadRuntimeResources();
			if (!this.isCurrentSessionLoad(loadToken)) return;
			const session = preferredSession(sessions, preferred);
			await this.selectSession(session?.id || "");
		} catch (error) {
			if (!this.isCurrentSessionLoad(loadToken)) return;
			this.error = error instanceof Error ? error.message : String(error);
			this.sessionHydrating = false;
			this.requestUpdate();
		}
	}

	private async loadWorkspaceWorkbenchData(workspaceId: string, loadToken: SessionLoadToken): Promise<void> {
		const [filesResult, gitResult, diffResult, eventsResult] = await Promise.allSettled([
			loadWorkspaceFilesRequest({ workspaceId }),
			loadWorkspaceGitStatusRequest({ workspaceId }),
			loadWorkspaceGitDiffRequest({ workspaceId }),
			loadWorkspaceActivityRequest({ workspaceId }),
		]);
		if (!this.isCurrentSessionLoad(loadToken)) return;
		if (eventsResult.status === "fulfilled") {
			this.workbenchActivityEvents = mergeWorkbenchEvents(this.workbenchActivityEvents, eventsResult.value);
		} else {
			this.workbenchActivityEvents = [];
			this.recordLocalErrorEvent("Workspace activity unavailable", eventsResult.reason);
		}
		if (filesResult.status === "fulfilled") {
			this.files = filesResult.value;
		} else {
			this.files = [];
			this.recordLocalErrorEvent("Workspace files unavailable", filesResult.reason);
		}
		if (gitResult.status === "fulfilled") {
			this.git = gitResult.value;
		} else {
			this.git = undefined;
			this.recordLocalErrorEvent("Git status unavailable", gitResult.reason);
		}
		if (diffResult.status === "fulfilled") {
			this.diff = diffResult.value;
			this.selectedDiffPath = diffResult.value.files[0]?.path || "";
		} else {
			this.diff = undefined;
			this.selectedDiffPath = "";
			this.recordLocalErrorEvent("Git diff unavailable", diffResult.reason);
		}
	}

	private async selectSession(sessionId: string): Promise<void> {
		const loadToken = this.invalidateSessionLoad();
		const selection = startSessionSelection(sessionId);
		this.sessionHydrating = selection.sessionHydrating;
		this.selectedSessionId = selection.selectedSessionId;
		this.interruptedPrompt = selection.interruptedPrompt;
		this.events = selection.events;
		this.closeRemoteSession();
		this.requestUpdate();
		if (!sessionId) {
			this.sessionHydrating = false;
			this.persistSelection();
			this.requestUpdate();
			return;
		}
		try {
			const result = await loadSelectedRemoteSession({
				workspaceId: this.selectedWorkspaceId,
				sessionId,
				origin: window.location.origin,
				models: this.models,
				selectedModelKey: this.selectedModelKey,
			});
			if (!this.isCurrentSessionLoad(loadToken)) return;
			if (result.status === "skipped") return;
			this.interruptedPrompt = result.interruptedPrompt;
			this.remoteSession = result.remoteSession;
			this.selectedModelKey = result.selectedModelKey;
			this.unsubscribeRemoteDaemon = this.remoteSession.subscribeDaemon((event) => {
				const next = applyRemoteDaemonEventState({
					currentEvents: this.events,
					currentExtensionUiRequest: this.extensionUiRequest,
					currentExtensionUiValue: this.extensionUiValue,
					event,
					sessions: this.sessions,
				});
				this.extensionUiRequest = next.extensionUiRequest;
				this.extensionUiValue = next.extensionUiValue;
				this.sessions = next.sessions;
				this.events = next.events;
				this.requestUpdate();
			});
			this.sessionHydrating = false;
			this.persistSelection();
			this.requestUpdate();
		} catch (error) {
			if (!this.isCurrentSessionLoad(loadToken)) return;
			this.error = error instanceof Error ? error.message : String(error);
			this.interruptedPrompt = "";
			this.sessionHydrating = false;
			this.requestUpdate();
		}
	}

	private async resumeInterruptedRun(): Promise<void> {
		if (!this.selectedSessionId) return;
		if (!this.interruptedPrompt) {
			this.error = "No interrupted prompt is available to resume.";
			this.requestUpdate();
			return;
		}
		if (!window.confirm(resumeInterruptedRunTrustText(this.interruptedPrompt))) return;
		const result = await resumeInterruptedRunRequest({
			workspaceId: this.selectedWorkspaceId,
			sessionId: this.selectedSessionId,
		});
		if (result.status === "skipped") return;
		if (result.status === "completed") {
			this.interruptedPrompt = "";
			this.sessions = applyInterruptedRunResumed(this.sessions, this.selectedSessionId);
			this.error = "";
			this.requestUpdate();
			return;
		}
		this.error = result.message;
		this.recordLocalErrorEvent(result.auditTitle, result.message);
		this.workbenchOpen = true;
		this.workbenchPanel = "timeline";
		this.activityFilter = "errors";
		this.requestUpdate();
	}

	private async createSession(): Promise<void> {
		if (!this.selectedWorkspaceId) return;
		this.invalidateSessionLoad();
		this.sessionHydrating = true;
		this.selectedSessionId = "";
		this.events = [];
		this.closeRemoteSession();
		this.requestUpdate();
		const result = await createSessionRequest({ workspaceId: this.selectedWorkspaceId });
		if (result.status === "completed") {
			await this.selectWorkspace(this.selectedWorkspaceId, { sessionId: result.session.id });
			return;
		}
		if (result.status === "failed") {
			this.error = result.message;
			this.sessionHydrating = false;
			this.requestUpdate();
		}
	}

	private openRemoteModelSelector = (): void => {
		const remoteSession = this.remoteSession;
		if (!remoteSession) return;
		const providers = configuredModelProviders(this.models);
		void ModelSelector.open(
			remoteSession.state.model as Model<never>,
			(model) => {
				this.selectedModelKey = modelSummaryKey(model);
				void remoteSession.setModel({ provider: model.provider, id: model.id });
				this.requestUpdate();
			},
			providers,
		);
	};

	private async postSessionAction(action: SessionAction, sessionId = this.selectedSessionId): Promise<void> {
		const result = await runSessionActionRequest({
			action,
			sessionId,
			sessions: this.sessions,
			workspaceId: this.selectedWorkspaceId,
		});
		if (result.status === "skipped") return;
		if (result.status === "completed") {
			if (this.selectedWorkspaceId)
				await this.selectWorkspace(this.selectedWorkspaceId, { sessionId: this.selectedSessionId });
			this.error = "";
			this.requestUpdate();
			return;
		}
		this.error = result.message;
		this.recordLocalErrorEvent(result.auditTitle, result.message);
		this.workbenchOpen = true;
		this.workbenchPanel = "timeline";
		this.activityFilter = "errors";
		this.requestUpdate();
	}

	private async loadCatalog(): Promise<void> {
		this.packageLoading = true;
		this.packageError = "";
		this.selectedPackage = undefined;
		this.packageDetailLoading = false;
		this.requestUpdate();
		const result = await loadPackageCatalogForPanel({
			query: this.packageQuery,
			type: this.packageType,
			page: this.packagePage,
		});
		if (result.status === "completed") {
			this.packages = result.value.packages;
			this.packageCatalog = result.value.catalog;
		} else {
			this.packageError = result.message;
		}
		this.packageLoading = false;
		this.requestUpdate();
	}

	private async loadInstalledPackages(): Promise<void> {
		const result = await loadInstalledPackagesForPanel({
			scope: this.packageScope,
			workspaceId: this.selectedWorkspaceId,
		});
		if (result.status === "completed") {
			this.installedPackages = result.value;
		} else {
			this.installedPackages = [];
			this.packageError = result.message;
			this.recordLocalErrorEvent(result.auditTitle || "Installed packages unavailable", result.message);
		}
		this.requestUpdate();
	}

	private async loadPackageJobs(): Promise<void> {
		const result = await loadPackageJobsForPanel();
		if (result.status === "completed") {
			this.packageJobs = result.value;
		} else {
			this.packageJobs = [];
			this.packageError = result.message;
			this.recordLocalErrorEvent(result.auditTitle || "Package jobs unavailable", result.message);
		}
		this.requestUpdate();
	}

	private async loadRuntimeResources(): Promise<void> {
		this.resourcesLoading = true;
		this.resourcesError = "";
		this.requestUpdate();
		const result = await loadRuntimeResourcesForPanel({ workspaceId: this.selectedWorkspaceId });
		if (result.status === "completed") {
			this.runtimeResources = result.value;
		} else {
			this.runtimeResources = EMPTY_RUNTIME_RESOURCES;
			this.resourcesError = result.message;
			this.recordLocalErrorEvent(result.auditTitle || "Runtime resources unavailable", result.message);
		}
		this.resourcesLoading = false;
		this.requestUpdate();
	}

	private recordLocalErrorEvent(title: string, error: unknown): void {
		const event = createClientErrorWorkbenchEvent(title, error, new Date().toISOString());
		this.workbenchActivityEvents = [
			event,
			...this.workbenchActivityEvents.filter((existing) => existing.id !== event.id),
		].slice(0, 80);
		this.persistLocalWorkbenchEvent(event);
	}

	private persistLocalWorkbenchEvent(event: WorkbenchEvent): void {
		if (!this.selectedWorkspaceId) return;
		void persistClientWorkbenchEvent({
			event,
			sessionId: this.selectedSessionId,
			workspaceId: this.selectedWorkspaceId,
		}).catch(() => undefined);
	}

	private async installPackage(pkg: PackageSummary): Promise<void> {
		await this.runPackageAction(async () => {
			const result = await installPackageFromPanel({
				confirmPrompt: (message) => window.confirm(message),
				packageScope: this.packageScope,
				pkg,
				workspaceId: this.selectedWorkspaceId,
			});
			if (result.status === "skipped") return;
			if (result.status === "operation") await this.trackPackageOperation(result.envelope);
		});
	}

	private async viewPackageDetails(pkg: PackageSummary): Promise<void> {
		this.packageDetailLoading = true;
		this.packageError = "";
		this.requestUpdate();
		const result = await loadPackageDetailsForPanel({ name: pkg.name });
		if (result.status === "completed") {
			this.selectedPackage = result.value;
		} else {
			this.packageError = result.message;
			this.recordLocalErrorEvent(result.auditTitle || "Package details unavailable", result.message);
		}
		this.packageDetailLoading = false;
		this.requestUpdate();
	}

	private async setPackageEnabled(source: string, enabled: boolean): Promise<void> {
		await this.runPackageAction(async () => {
			const result = await setPackageEnabledFromPanel({
				confirmPrompt: (message) => window.confirm(message),
				enabled,
				packageScope: this.packageScope,
				source,
				workspaceId: this.selectedWorkspaceId,
			});
			if (result.status === "skipped") return;
			if (result.status !== "settings-updated") return;
			this.installedPackages = result.packages;
			this.recordPackageAction(result.result);
			await this.loadRuntimeResources();
			this.packageStateRefreshReason = "";
		});
	}

	private async removePackage(source: string): Promise<void> {
		await this.runPackageAction(async () => {
			const result = await removePackageFromPanel({
				confirmPrompt: (message) => window.confirm(message),
				packageScope: this.packageScope,
				source,
				workspaceId: this.selectedWorkspaceId,
			});
			if (result.status === "skipped") return;
			if (result.status === "operation") await this.trackPackageOperation(result.envelope);
		});
	}

	private async updatePackage(source?: string): Promise<void> {
		await this.runPackageAction(async () => {
			const result = await updatePackageFromPanel({
				confirmPrompt: (message) => window.confirm(message),
				packageScope: this.packageScope,
				source,
				workspaceId: this.selectedWorkspaceId,
			});
			if (result.status === "skipped") return;
			if (result.status === "operation") await this.trackPackageOperation(result.envelope);
		});
	}

	private async cancelPackageJob(jobId: string): Promise<void> {
		await this.runPackageAction(async () => {
			const job = await cancelPackageJobRequest({ jobId });
			this.recordPackageJob(job);
			this.packageStateRefreshReason =
				getPackageResourceRefreshReason(job, job.id) ||
				"Reload package resources before trusting installed package state.";
			await this.loadPackageJobs();
		});
	}

	private async reloadPackageResources(): Promise<void> {
		await this.runPackageAction(async () => {
			const result = await reloadPackageResourcesRequest({
				workspaceId: this.selectedWorkspaceId,
				sessionId: this.selectedSessionId,
			});
			this.recordPackageAction(result.result ?? result);
			await this.loadInstalledPackages();
			await this.loadRuntimeResources();
			this.packageStateRefreshReason = "";
		});
	}

	private async runPackageAction(action: () => Promise<void>): Promise<void> {
		this.packageError = "";
		this.requestUpdate();
		try {
			await action();
		} catch (error) {
			this.packageError = error instanceof Error ? error.message : String(error);
			this.recordLocalErrorEvent("Package action failed", error);
			this.activityFilter = "errors";
			this.requestUpdate();
		}
	}

	private async trackPackageOperation(envelope: PackageActionEnvelope): Promise<void> {
		const result = await trackPackageOperationRequest({
			envelope,
			pollJob: (jobId) => this.pollPackageJob(jobId),
		});
		if (result.action) this.recordPackageAction(result.action);
		for (const job of result.jobs) this.recordPackageJob(job);
		if (result.shouldReloadPackageJobs) await this.loadPackageJobs();
		if (result.refreshReason) {
			this.packageStateRefreshReason = result.refreshReason;
		}
		if (result.shouldReloadInstalledPackages) {
			await this.loadInstalledPackages();
		}
		if (result.shouldReloadRuntimeResources) {
			await this.loadRuntimeResources();
		}
		if (!result.refreshReason) this.packageStateRefreshReason = "";
		if (result.completionError) throw new Error(result.completionError);
	}

	private async pollPackageJob(jobId: string): Promise<PackageJob | undefined> {
		for (let attempt = 0; attempt < 60; attempt += 1) {
			const { job } = await api<{ job: PackageJob }>(`/api/packages/jobs/${encodeURIComponent(jobId)}`);
			if (job.status === "completed" || job.status === "failed" || job.status === "cancelled") return job;
			await new Promise((resolve) => setTimeout(resolve, 500));
		}
		return undefined;
	}

	private recordPackageJob(job: PackageJob): void {
		const state = recordPackageJobState({
			events: this.workbenchActivityEvents,
			job,
			jobs: this.packageJobs,
		});
		this.workbenchActivityEvents = state.events;
		this.packageJobs = state.jobs;
		this.requestUpdate();
	}

	private recordPackageAction(result: Partial<PackageActionResult>): void {
		this.workbenchActivityEvents = recordPackageActionState({
			createdAt: new Date().toISOString(),
			events: this.workbenchActivityEvents,
			result,
		});
		this.requestUpdate();
	}

	private get runtimeResourceCount(): number {
		return (
			this.runtimeResources.extensions.length +
			this.runtimeResources.skills.length +
			this.runtimeResources.prompts.length +
			this.runtimeResources.themes.length +
			this.runtimeResources.agents.length +
			this.runtimeResources.commands.length
		);
	}

	private get activityEvents(): DaemonEvent[] {
		return getActivityEvents(this.events, this.activityFilter);
	}

	private get terminalEvents(): DaemonEvent[] {
		return getTerminalEvents(this.events);
	}

	protected override render(): TemplateResult {
		return html`
			<link rel="stylesheet" href=${webUiCssUrl} />
			<div class="shell ${this.workbenchOpen ? "workbench-open" : ""} ${this.sidebarCollapsed ? "sidebar-collapsed" : ""}">
				${this.renderSidebar()}
				${this.renderChat()}
				${this.workbenchOpen ? this.renderWorkbench() : html``}
			</div>
			${renderExtensionRequestDialog({
				request: this.extensionUiRequest,
				value: this.extensionUiValue,
				onValueChange: (value) => {
					this.extensionUiValue = value;
					this.requestUpdate();
				},
				onRespond: (value) => void this.respondExtensionUiRequest(value),
			})}
		`;
	}

	private async respondExtensionUiRequest(value: unknown): Promise<void> {
		const result = await postExtensionUiResponse({ request: this.extensionUiRequest, value });
		if (result.status === "completed" || result.status === "skipped") {
			this.error = "";
		} else {
			this.error = result.message;
		}
		this.extensionUiRequest = undefined;
		this.extensionUiValue = "";
		this.requestUpdate();
	}

	private renderSidebar(): TemplateResult {
		return renderProjectNavigation({
			projects: this.projects,
			workspaces: this.workspaces,
			sessions: this.sessions,
			selectedProjectId: this.selectedProjectId,
			selectedWorkspaceId: this.selectedWorkspaceId,
			selectedSessionId: this.selectedSessionId,
			projectPath: this.projectPath,
			projectComposerOpen: this.projectComposerOpen,
			sidebarQuery: this.sidebarQuery,
			sidebarCollapsed: this.sidebarCollapsed,
			error: this.error,
			onReload: () => void this.loadInitial(),
			onOpenActions: () => this.openWorkbench("actions"),
			onOpenPackages: () => this.openWorkbench("packages"),
			onProjectPathChange: (path) => {
				this.projectPath = path;
			},
			onProjectComposerToggle: (open) => {
				this.projectComposerOpen = open;
				if (!open) this.projectPath = "";
				this.requestUpdate();
			},
			onSidebarQueryChange: (query) => {
				this.sidebarQuery = query;
				this.requestUpdate();
			},
			onToggleSidebar: this.toggleSidebar,
			onCreateProject: () => void this.createProject(),
			onDeleteProject: (projectId) => void this.deleteProject(projectId),
			onSelectProject: (projectId) => void this.selectProject(projectId),
			onSelectWorkspace: (workspaceId) => void this.selectWorkspace(workspaceId),
			onSelectSession: (sessionId) => void this.selectSession(sessionId),
			onSessionAction: (action, sessionId) => void this.postSessionAction(action, sessionId),
		});
	}

	private renderChat(): TemplateResult {
		return html`
			<pi-agent-session-host
				class="chat"
				.remoteSession=${this.remoteSession}
				.selectedSessionTitle=${this.selectedSession?.title || ""}
				.selectedSessionStatus=${this.selectedSessionStatus}
				.selectedWorkspacePath=${this.selectedWorkspace?.path || ""}
				.sessionHydrating=${this.sessionHydrating && Boolean(this.selectedSessionId || this.selectedSession?.title)}
				.hasInterruptedPrompt=${Boolean(this.interruptedPrompt)}
				.sessions=${this.sessions}
				.selectedSessionId=${this.selectedSessionId}
				.selectedModelKey=${this.selectedModelKey}
				.selectedWorkspaceAvailable=${Boolean(this.selectedWorkspaceId)}
				.sidebarCollapsed=${this.sidebarCollapsed}
				.changedFileCount=${this.changedFileCount}
				.activityEventCount=${this.activityEvents.length}
				.onOpenWorkbench=${(panel: "overview") => this.openWorkbench(panel)}
				.onCreateSession=${() => void this.createSession()}
				.onSessionAction=${(action: "abort" | "stop") => void this.postSessionAction(action)}
				.onToggleSidebar=${this.toggleSidebar}
				.onResumeInterrupted=${() => void this.resumeInterruptedRun()}
				.onSelectSession=${(sessionId: string) => void this.selectSession(sessionId)}
				.onModelSelect=${this.openRemoteModelSelector}
			></pi-agent-session-host>
		`;
	}

	private renderWorkbench(): TemplateResult {
		return renderWorkbenchDrawer({
			panel: this.workbenchPanel,
			activityFilter: this.activityFilter,
			files: this.files,
			diff: this.diff,
			selectedDiffPath: this.selectedDiffPath,
			selectedSession: this.selectedSession,
			selectedModelKey: this.selectedModelKey,
			changedFileCount: this.changedFileCount,
			installedPackages: this.installedPackages,
			runtimeResourceCount: this.runtimeResourceCount,
			runtimeResources: this.runtimeResources,
			visibleWorkbenchEvents: this.visibleWorkbenchEvents,
			activityEvents: this.activityEvents,
			terminalEvents: this.terminalEvents,
			plugins: this.plugins,
			pluginDiagnostics: this.pluginDiagnostics,
			packagesPanel: this.renderPackagesPanel(),
			onClose: () => {
				this.workbenchOpen = false;
				this.requestUpdate();
			},
			onOpenPanel: (panel) => this.openWorkbench(panel),
			onActivityFilterChange: (filter) => {
				this.activityFilter = filter;
				this.requestUpdate();
			},
			onSelectDiffPath: (path) => {
				this.selectedDiffPath = path;
				this.requestUpdate();
			},
			onCreateSession: () => void this.createSession(),
			onAbortRun: () => void this.postSessionAction("abort"),
			onStopRun: () => void this.postSessionAction("stop"),
			onResumeInterruptedRun: () => void this.resumeInterruptedRun(),
			onRunPluginAction: (pluginId, actionId) => void this.runPluginAction(pluginId, actionId),
			onViewPluginPanel: (pluginId, panelId) => void this.viewPluginPanel(pluginId, panelId),
			onRunRuntimeResource: (kind, resource) => void this.runRuntimeResource(kind, resource),
		});
	}

	private openWorkbench(panel: WorkbenchPanel): void {
		this.workbenchPanel = panel;
		this.workbenchOpen = true;
		if (panel === "packages") {
			if (this.packages.length === 0 && !this.packageLoading) void this.loadCatalog();
			void this.loadRuntimeResources();
			void this.loadPackageJobs();
		}
		this.requestUpdate();
	}

	private get visibleWorkbenchEvents(): WorkbenchEvent[] {
		return filterWorkbenchEvents(this.workbenchActivityEvents, this.activityFilter);
	}

	private applyWorkbenchActionResult(result: WorkbenchActionResult): void {
		const next = applyWorkbenchActionResult({
			currentActivityFilter: this.activityFilter,
			events: this.workbenchActivityEvents,
			result,
		});
		this.workbenchActivityEvents = next.events;
		this.activityFilter = next.activityFilter;
		this.error = next.error;
		if (next.audit) this.recordLocalErrorEvent(next.audit.title, next.audit.message);
	}

	private get packagePanelState() {
		return {
			packageScope: this.packageScope,
			packageQuery: this.packageQuery,
			packageType: this.packageType,
			packagePage: this.packagePage,
		};
	}

	private applyPackagePanelState(state: ReturnType<typeof changePackageScope>): void {
		this.packageScope = state.packageScope;
		this.packageQuery = state.packageQuery;
		this.packageType = state.packageType;
		this.packagePage = state.packagePage;
	}

	private async runPluginAction(pluginId: string, actionId: string): Promise<void> {
		const result = await runTrustedPluginActionFromWorkbench({
			actionId,
			pluginId,
			plugins: this.plugins,
			sessionId: this.selectedSessionId,
			workspaceId: this.selectedWorkspaceId,
			createdAt: new Date().toISOString(),
			confirmPrompt: (message) => window.confirm(message),
		});
		this.applyWorkbenchActionResult(result);
		this.requestUpdate();
	}

	private async viewPluginPanel(pluginId: string, panelId: string): Promise<void> {
		const result = await viewPluginPanelFromWorkbench({
			panelId,
			pluginId,
			plugins: this.plugins,
			sessionId: this.selectedSessionId,
			workspaceId: this.selectedWorkspaceId,
			createdAt: new Date().toISOString(),
		});
		this.applyWorkbenchActionResult(result);
		this.requestUpdate();
	}

	private async runRuntimeResource(kind: RuntimeResourceActionKind, resource: RuntimeResourceSummary): Promise<void> {
		const result = await runRuntimeResourceFromWorkbench({
			createdAt: new Date().toISOString(),
			kind,
			resource,
			sessionId: this.selectedSessionId,
			workspaceId: this.selectedWorkspaceId,
		});
		this.applyWorkbenchActionResult(result);
		this.requestUpdate();
	}

	private renderPackagesPanel(): TemplateResult {
		return renderPackageMarketPanel({
			packageScope: this.packageScope,
			packageQuery: this.packageQuery,
			packageType: this.packageType,
			packagePage: this.packagePage,
			packageError: this.packageError,
			packageStateRefreshReason: this.packageStateRefreshReason,
			packageCatalog: this.packageCatalog,
			selectedPackage: this.selectedPackage,
			packageDetailLoading: this.packageDetailLoading,
			resourcesError: this.resourcesError,
			resourcesLoading: this.resourcesLoading,
			runtimeResources: this.runtimeResources,
			installedPackages: this.installedPackages,
			packageJobs: this.packageJobs,
			packageLoading: this.packageLoading,
			packages: this.packages,
			onPackageScopeChange: (scope) => {
				this.applyPackagePanelState(changePackageScope(this.packagePanelState, scope));
				void this.loadInstalledPackages();
			},
			onCatalogSearch: () => void this.loadCatalog(),
			onUpdatePackage: (source) => void this.updatePackage(source),
			onReloadPackageResources: () => void this.reloadPackageResources(),
			onPackageQueryChange: (query) => {
				this.applyPackagePanelState(changePackageQuery(this.packagePanelState, query));
			},
			onPackageTypeChange: (type) => {
				this.applyPackagePanelState(changePackageType(this.packagePanelState, type));
				void this.loadCatalog();
			},
			onPackagePageChange: (page) => {
				this.applyPackagePanelState(changePackagePage(this.packagePanelState, page));
				void this.loadCatalog();
			},
			onSetPackageEnabled: (source, enabled) => void this.setPackageEnabled(source, enabled),
			onRemovePackage: (source) => void this.removePackage(source),
			onInstallPackage: (pkg) => void this.installPackage(pkg),
			onViewPackageDetails: (pkg) => void this.viewPackageDetails(pkg),
			onCancelPackageJob: (jobId) => void this.cancelPackageJob(jobId),
		});
	}
}

customElements.define("pi-agent-web-app", PiAgentWebApp);
