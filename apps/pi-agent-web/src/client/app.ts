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

class PiAgentWebApp extends LitElement {
	static styles = css`
		:host {
			--bg: #f8f7f2;
			--panel: #fbfaf7;
			--surface: #fffdf9;
			--border: #dfddd4;
			--border-strong: #cbc8bc;
			--text: #1f241f;
			--muted-text: #687166;
			--faint: #8d9388;
			--brand: #28533c;
			--brand-soft: #e7efe6;
			--danger: #9b2f24;
			--background: var(--bg);
			--foreground: var(--text);
			--card: var(--surface);
			--card-foreground: var(--text);
			--popover: var(--surface);
			--popover-foreground: var(--text);
			--primary: var(--brand);
			--primary-foreground: #ffffff;
			--secondary: #efeee8;
			--secondary-foreground: var(--text);
			--muted: #efeee8;
			--muted-foreground: var(--muted-text);
			--accent: #eef3ec;
			--accent-foreground: var(--brand);
			--destructive: var(--danger);
			--destructive-foreground: #ffffff;
			--input: var(--border-strong);
			--ring: color-mix(in oklch, var(--brand) 44%, white);
			display: block;
			height: 100vh;
			background: var(--bg);
			color: var(--text);
			font: 13px/1.45 ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
		}

		.shell {
			display: grid;
			grid-template-columns: 52px minmax(260px, 310px) minmax(0, 1fr);
			height: 100%;
			min-width: 0;
			min-height: 0;
			overflow: hidden;
		}

		.shell.workbench-open {
			grid-template-columns: 52px minmax(260px, 310px) minmax(0, 1fr) minmax(360px, 420px);
		}

		.rail,
		.sidebar,
		.workbench {
			min-width: 0;
			background: var(--panel);
		}

		.rail {
			display: flex;
			flex-direction: column;
			align-items: center;
			gap: 8px;
			padding: 10px 6px;
			border-right: 1px solid var(--border);
		}

		.logo,
		.rail-button {
			display: grid;
			width: 34px;
			height: 34px;
			place-items: center;
			border-radius: 8px;
			font-weight: 760;
		}

		.logo {
			background: var(--brand);
			color: white;
		}

		button,
		input,
		select {
			font: inherit;
		}

		button {
			border: 1px solid var(--border-strong);
			border-radius: 8px;
			background: var(--surface);
			color: var(--text);
			padding: 7px 10px;
			cursor: pointer;
		}

		button:hover:not(:disabled) {
			background: color-mix(in oklch, var(--text) 5%, var(--surface));
		}

		button:disabled {
			cursor: not-allowed;
			opacity: 0.45;
		}

		button.primary {
			background: var(--brand);
			border-color: var(--brand);
			color: white;
		}

		button.ghost,
		.rail-button {
			border-color: transparent;
			background: transparent;
		}

		.rail-button.active,
		.rail-button:hover {
			background: color-mix(in oklch, var(--text) 7%, transparent);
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
			display: grid;
			grid-template-rows: 50px auto 1fr;
			border-right: 1px solid var(--border);
			overflow: hidden;
		}

		.header {
			display: flex;
			align-items: center;
			justify-content: space-between;
			gap: 10px;
			height: 50px;
			box-sizing: border-box;
			padding: 0 14px;
			border-bottom: 1px solid var(--border);
		}

		h1,
		h2,
		h3 {
			margin: 0;
			font-size: 13px;
			font-weight: 700;
			letter-spacing: 0;
		}

		.project-form {
			display: grid;
			gap: 8px;
			padding: 10px;
			border-bottom: 1px solid var(--border);
		}

		.nav-stack,
		.workbench-body {
			min-height: 0;
			overflow: auto;
		}

		.nav-stack {
			display: flex;
			flex-direction: column;
			gap: 12px;
			padding: 12px 10px;
		}

		.section {
			display: grid;
			gap: 5px;
		}

		.section-title {
			display: flex;
			justify-content: space-between;
			padding: 5px 7px 3px;
			color: var(--faint);
			font-size: 11px;
			font-weight: 760;
			text-transform: uppercase;
		}

		.item {
			display: grid;
			gap: 3px;
			width: 100%;
			text-align: left;
			border-color: transparent;
			background: transparent;
			padding: 8px 9px;
		}

		.item.active {
			background: var(--brand-soft);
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
			border-color: color-mix(in oklch, var(--brand) 36%, transparent);
			background: var(--brand-soft);
			color: var(--brand);
		}

		.chip.danger {
			border-color: color-mix(in oklch, var(--danger) 32%, transparent);
			color: var(--danger);
		}

		.chat {
			display: grid;
			grid-template-rows: 50px 1fr;
			min-width: 0;
			min-height: 0;
			background:
				linear-gradient(180deg, color-mix(in oklch, var(--panel) 72%, transparent), transparent 120px),
				var(--bg);
		}

		.chat-title {
			display: grid;
			min-width: 0;
		}

		.chat-actions {
			display: flex;
			align-items: center;
			gap: 7px;
		}

		.agent-host,
		agent-interface,
		pi-chat-panel {
			display: block;
			height: 100%;
			min-height: 0;
			overflow: hidden;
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
			background: #ecebe4;
			color: #20251f;
		}

		.markdown-content pre,
		code-block pre {
			background: #efede7;
		}

		.empty {
			display: grid;
			max-width: 560px;
			margin: 18vh auto 0;
			gap: 10px;
			padding: 0 22px;
			color: var(--muted-text);
		}

		.empty h2 {
			color: var(--text);
			font-size: 18px;
		}

		.overview-grid {
			display: grid;
			grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
			max-width: 860px;
			margin: 18px auto 0;
			gap: 8px;
			padding: 0 22px;
		}

		.overview-card,
		.panel-card,
		.package-card {
			display: grid;
			gap: 7px;
			border: 1px solid var(--border);
			border-radius: 8px;
			background: var(--surface);
			padding: 9px;
		}

		.overview-card.active {
			border-color: color-mix(in oklch, var(--brand) 35%, var(--border));
			background: color-mix(in oklch, var(--brand-soft) 50%, var(--surface));
		}

		.workbench {
			display: grid;
			grid-template-rows: 50px auto 1fr;
			border-left: 1px solid var(--border);
			overflow: hidden;
		}

		.tabs {
			display: grid;
			grid-template-columns: repeat(6, minmax(0, 1fr));
			gap: 4px;
			padding: 8px;
			border-bottom: 1px solid var(--border);
		}

		.tabs button {
			height: 30px;
			padding: 0 6px;
			border-color: transparent;
			background: transparent;
			color: var(--muted-text);
			font-size: 12px;
		}

		.tabs button.active {
			border-color: var(--border);
			background: var(--surface);
			color: var(--text);
		}

		.panel {
			display: grid;
			gap: 10px;
			padding: 13px 14px;
			border-bottom: 1px solid var(--border);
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
			height: 26px;
			padding: 0 8px;
			font-size: 12px;
		}

		.timeline-filters button.active,
		.type-filters button.active {
			background: var(--brand);
			border-color: var(--brand);
			color: white;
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

		.resource-row {
			display: grid;
			gap: 4px;
			border: 1px solid var(--border);
			border-radius: 8px;
			background: color-mix(in oklch, var(--surface) 82%, var(--panel));
			padding: 7px 8px;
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
			border-radius: 8px;
			background: #efede7;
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
			background: color-mix(in oklch, var(--danger) 9%, white);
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
			background: color-mix(in oklch, #000 18%, transparent);
			padding: 18px;
		}

		.modal {
			display: grid;
			width: min(420px, 100%);
			gap: 12px;
			border: 1px solid var(--border-strong);
			border-radius: 8px;
			background: var(--surface);
			padding: 16px;
			box-shadow: 0 20px 50px color-mix(in oklch, #000 18%, transparent);
		}

		.modal-actions {
			display: flex;
			justify-content: flex-end;
			gap: 8px;
		}

		@media (max-width: 1200px) {
			.shell,
			.shell.workbench-open {
				grid-template-columns: 52px minmax(250px, 300px) minmax(0, 1fr);
			}

			.workbench {
				position: fixed;
				top: 0;
				right: 0;
				bottom: 0;
				z-index: 5;
				width: min(420px, calc(100vw - 52px));
				box-shadow: -18px 0 40px color-mix(in oklch, #000 12%, transparent);
			}
		}

		@media (max-width: 720px) {
			.shell,
			.shell.workbench-open {
				grid-template-columns: 1fr;
			}

			.rail,
			.sidebar {
				display: none;
			}

			.workbench {
				width: 100vw;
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
	private selectedModelKey = "";
	private selectedDiffPath = "";
	private interruptedPrompt = "";
	private packageQuery = "";
	private packageType: PackageType | "all" = "all";
	private packagePage = 1;
	private packageScope: PackageScope = "project";
	private workbenchPanel: WorkbenchPanel = "overview";
	private activityFilter: ActivityFilter = "all";
	private workbenchOpen = true;
	private error = "";
	private packageError = "";
	private packageStateRefreshReason = "";
	private packageCatalog: PackageCatalogMetadata | undefined;
	private selectedPackage: PackageSummary | undefined;
	private packageDetailLoading = false;
	private packageLoading = false;
	private resourcesError = "";
	private resourcesLoading = false;

	override connectedCallback(): void {
		super.connectedCallback();
		void this.loadInitial();
	}

	override disconnectedCallback(): void {
		this.closeRemoteSession();
		super.disconnectedCallback();
	}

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
			this.requestUpdate();
			return;
		}
		this.projectPath = "";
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
			<div class="shell ${this.workbenchOpen ? "workbench-open" : ""}">
				${this.renderRail()}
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

	private renderRail(): TemplateResult {
		return html`
			<aside class="rail" aria-label="Primary navigation">
				<div class="logo">π</div>
				<button class="rail-button active" title="Sessions">S</button>
				<button class="rail-button" title="Packages" @click=${() => this.openWorkbench("packages")}>P</button>
				<button class="rail-button" title="Actions" @click=${() => this.openWorkbench("actions")}>A</button>
				<div style="flex: 1"></div>
				<button class="rail-button" title="Reload" @click=${() => void this.loadInitial()}>R</button>
			</aside>
		`;
	}

	private renderSidebar(): TemplateResult {
		return renderProjectNavigation({
			projects: this.projects,
			workspaces: this.workspaces,
			sessions: this.sessions,
			selectedProjectId: this.selectedProjectId,
			selectedWorkspaceId: this.selectedWorkspaceId,
			selectedSessionId: this.selectedSessionId,
			selectedWorkspaceAvailable: Boolean(this.selectedWorkspaceId),
			projectPath: this.projectPath,
			error: this.error,
			onReload: () => void this.loadInitial(),
			onProjectPathChange: (path) => {
				this.projectPath = path;
			},
			onCreateProject: () => void this.createProject(),
			onDeleteProject: (projectId) => void this.deleteProject(projectId),
			onSelectProject: (projectId) => void this.selectProject(projectId),
			onSelectWorkspace: (workspaceId) => void this.selectWorkspace(workspaceId),
			onCreateSession: () => void this.createSession(),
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
				.sessionHydrating=${this.sessionHydrating}
				.hasInterruptedPrompt=${Boolean(this.interruptedPrompt)}
				.sessions=${this.sessions}
				.selectedSessionId=${this.selectedSessionId}
				.changedFileCount=${this.changedFileCount}
				.activityEventCount=${this.activityEvents.length}
				.onOpenWorkbench=${(panel: "overview") => this.openWorkbench(panel)}
				.onSessionAction=${(action: "abort" | "stop") => void this.postSessionAction(action)}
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
