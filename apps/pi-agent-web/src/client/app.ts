import type { Model } from "@earendil-works/pi-ai";
import "@earendil-works/pi-web-ui";
import {
	AppStorage,
	type ChatPanel,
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
	PackageScope,
	PackageSummary,
	PackageType,
	PluginManifest,
	Project,
	RuntimeResourceSummary,
	RuntimeResourcesResponse,
	SessionHistoryResponse,
	SessionSummary,
	WorkbenchEvent,
	Workspace,
	WorkspaceGitDiff,
	WorkspaceGitDiffFile,
} from "../shared/types.js";
import { createScopedSessionPaths, RemotePiAgentSession } from "./remote-session.js";
import { asWebUiAgentSession } from "./web-ui-session-adapter.js";

const SELECTION_STORAGE_KEY = "pi-agent-web:selected-shell-state";
const EMPTY_RUNTIME_RESOURCES: RuntimeResourcesResponse = {
	extensions: [],
	skills: [],
	prompts: [],
	themes: [],
	agents: [],
	commands: [],
};

interface WorkspaceFileEntry {
	name: string;
	path: string;
	kind: "file" | "directory";
}

interface WorkspaceGitStatus {
	available: boolean;
	branch?: string;
	lines: string[];
}

interface PersistedSelection {
	projectId?: string;
	workspaceId?: string;
	sessionId?: string;
}

type WorkbenchPanel = "overview" | "timeline" | "diff" | "terminal" | "actions" | "packages";
type ActivityFilter = "all" | "messages" | "tools" | "files" | "terminal" | "packages" | "errors";

interface PackageActionEnvelope extends Partial<PackageActionResult> {
	result?: PackageActionResult;
}

interface AgentTextContent {
	type?: string;
	text?: string;
}

interface AgentEventPayload {
	type?: string;
	name?: string;
	toolName?: string;
	command?: string;
	path?: string;
	message?: {
		role?: string;
		content?: AgentTextContent[];
		model?: string;
		provider?: string;
	};
}

interface ExtensionUiPayload {
	title?: string;
	message?: string;
	placeholder?: string;
	options?: string[];
}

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

function asRecord(value: unknown): Record<string, unknown> | undefined {
	return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : undefined;
}

function asString(value: unknown): string | undefined {
	return typeof value === "string" ? value : undefined;
}

function getAgentPayload(event: DaemonEvent): AgentEventPayload | undefined {
	if (event.type !== "agent_event") return undefined;
	const payload = asRecord(event.event);
	if (!payload) return undefined;
	const messageRecord = asRecord(payload.message);
	const content = Array.isArray(messageRecord?.content)
		? messageRecord.content.reduce<AgentTextContent[]>((parts, part) => {
				const record = asRecord(part);
				if (record) parts.push({ type: asString(record.type), text: asString(record.text) });
				return parts;
			}, [])
		: undefined;
	return {
		type: asString(payload.type),
		name: asString(payload.name),
		toolName: asString(payload.toolName) || asString(payload.tool_name),
		command: asString(payload.command),
		path: asString(payload.path),
		message: messageRecord
			? {
					role: asString(messageRecord.role),
					content,
					model: asString(messageRecord.model),
					provider: asString(messageRecord.provider),
				}
			: undefined,
	};
}

function isArtifactDaemonEvent(event: DaemonEvent): boolean {
	const payload = getAgentPayload(event);
	return payload?.toolName === "artifacts" || payload?.name === "artifacts";
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
	const response = await fetch(path, {
		...init,
		headers: {
			"content-type": "application/json",
			...init?.headers,
		},
	});
	if (!response.ok) {
		const body = (await response.json().catch(() => ({}))) as { error?: string };
		throw new Error(body.error || `Request failed: ${response.status}`);
	}
	return (await response.json()) as T;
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
	private events: DaemonEvent[] = [];
	private packageActivityEvents: WorkbenchEvent[] = [];
	private packages: PackageSummary[] = [];
	private installedPackages: InstalledPackage[] = [];
	private runtimeResources: RuntimeResourcesResponse = EMPTY_RUNTIME_RESOURCES;
	private extensionUiRequest: ExtensionUiRequest | undefined;
	private extensionUiValue = "";
	private remoteSession: RemotePiAgentSession | undefined;
	private configuredChatSession: RemotePiAgentSession | undefined;
	private unsubscribeRemoteDaemon: (() => void) | undefined;
	private selectedProjectId = "";
	private selectedWorkspaceId = "";
	private selectedSessionId = "";
	private projectPath = "";
	private selectedModelKey = "";
	private selectedDiffPath = "";
	private packageQuery = "";
	private packageType: PackageType | "all" = "all";
	private packageScope: PackageScope = "project";
	private workbenchPanel: WorkbenchPanel = "overview";
	private activityFilter: ActivityFilter = "all";
	private workbenchOpen = true;
	private error = "";
	private packageError = "";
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

	private get changedFileCount(): number {
		return this.diff?.files.length ?? this.git?.lines.filter((line) => !line.startsWith("## ")).length ?? 0;
	}

	private get persistedSelection(): PersistedSelection {
		const stored = localStorage.getItem(SELECTION_STORAGE_KEY);
		if (!stored) return {};
		try {
			const value = JSON.parse(stored) as unknown;
			const record = asRecord(value);
			if (!record) return {};
			return {
				projectId: asString(record.projectId),
				workspaceId: asString(record.workspaceId),
				sessionId: asString(record.sessionId),
			};
		} catch {
			return {};
		}
	}

	private closeRemoteSession(): void {
		this.unsubscribeRemoteDaemon?.();
		this.unsubscribeRemoteDaemon = undefined;
		this.remoteSession?.close();
		this.remoteSession = undefined;
		this.configuredChatSession = undefined;
	}

	private persistSelection(): void {
		localStorage.setItem(
			SELECTION_STORAGE_KEY,
			JSON.stringify({
				projectId: this.selectedProjectId,
				workspaceId: this.selectedWorkspaceId,
				sessionId: this.selectedSessionId,
			} satisfies PersistedSelection),
		);
	}

	private async loadInitial(): Promise<void> {
		try {
			const [{ projects }, { plugins }, { models }] = await Promise.all([
				api<{ projects: Project[] }>("/api/projects"),
				api<{ plugins: PluginManifest[] }>("/api/plugins/manifest"),
				api<{ models: ModelSummary[] }>("/api/models"),
			]);
			this.projects = projects;
			this.plugins = plugins;
			this.models = models;
			const configured = models.find((model) => model.configured);
			this.selectedModelKey = configured ? `${configured.provider}/${configured.id}` : this.selectedModelKey;
			const persisted = this.persistedSelection;
			const project = projects.find((candidate) => candidate.id === persisted.projectId) || projects[0];
			if (project) await this.selectProject(project.id, persisted);
			if (this.selectedWorkspaceId) await this.loadInstalledPackages();
			this.error = "";
		} catch (error) {
			this.error = error instanceof Error ? error.message : String(error);
		}
		this.requestUpdate();
	}

	private async createProject(): Promise<void> {
		try {
			const path = this.projectPath.trim();
			if (!path) return;
			await api("/api/projects", {
				method: "POST",
				body: JSON.stringify({ path, name: path.split(/[\\/]/).pop() || path }),
			});
			this.projectPath = "";
			await this.loadInitial();
		} catch (error) {
			this.error = error instanceof Error ? error.message : String(error);
		}
	}

	private async selectProject(projectId: string, preferred: PersistedSelection = {}): Promise<void> {
		this.selectedProjectId = projectId;
		const { workspaces } = await api<{ workspaces: Workspace[] }>(
			`/api/projects/${encodeURIComponent(projectId)}/workspaces`,
		);
		this.workspaces = workspaces;
		this.sessions = [];
		this.files = [];
		this.git = undefined;
		this.diff = undefined;
		this.runtimeResources = EMPTY_RUNTIME_RESOURCES;
		const workspace = workspaces.find((candidate) => candidate.id === preferred.workspaceId) || workspaces[0];
		if (workspace) await this.selectWorkspace(workspace.id, preferred);
		this.persistSelection();
	}

	private async selectWorkspace(workspaceId: string, preferred: PersistedSelection = {}): Promise<void> {
		this.selectedWorkspaceId = workspaceId;
		const [{ sessions }, { files }, { git }, { diff }, { events }] = await Promise.all([
			api<{ sessions: SessionSummary[] }>(`/api/workspaces/${encodeURIComponent(workspaceId)}/sessions`),
			api<{ files: WorkspaceFileEntry[] }>(`/api/workspaces/${encodeURIComponent(workspaceId)}/files`),
			api<{ git: WorkspaceGitStatus }>(`/api/workspaces/${encodeURIComponent(workspaceId)}/git-status`),
			api<{ diff: WorkspaceGitDiff }>(`/api/workspaces/${encodeURIComponent(workspaceId)}/git-diff`),
			api<{ events: WorkbenchEvent[] }>(`/api/workspaces/${encodeURIComponent(workspaceId)}/activity`),
		]);
		this.sessions = sessions;
		this.files = files;
		this.git = git;
		this.diff = diff;
		this.packageActivityEvents = events.filter((event) => event.type === "package");
		this.selectedDiffPath = diff.files[0]?.path || "";
		await this.loadInstalledPackages();
		await this.loadRuntimeResources();
		const session = sessions.find((candidate) => candidate.id === preferred.sessionId) || sessions[0];
		await this.selectSession(session?.id || "");
		this.persistSelection();
	}

	private async selectSession(sessionId: string): Promise<void> {
		this.selectedSessionId = sessionId;
		this.events = [];
		this.closeRemoteSession();
		if (!sessionId) {
			this.persistSelection();
			this.requestUpdate();
			return;
		}
		const paths = createScopedSessionPaths(this.selectedWorkspaceId, sessionId);
		const history = await api<SessionHistoryResponse>(paths.history);
		this.remoteSession = new RemotePiAgentSession(
			this.selectedWorkspaceId,
			sessionId,
			window.location.origin,
			history,
			this.models,
		);
		this.selectedModelKey = history.model ? `${history.model.provider}/${history.model.id}` : this.selectedModelKey;
		this.unsubscribeRemoteDaemon = this.remoteSession.subscribeDaemon((event) => {
			if (event.type === "extension_ui_request") {
				this.extensionUiRequest = event.request;
				this.extensionUiValue = this.extensionUiPayload(event.request).options?.[0] || "";
			}
			this.events = [...this.events, event].slice(-240);
			if (isArtifactDaemonEvent(event)) {
				void this.syncArtifactsPanel();
			}
			this.requestUpdate();
		});
		this.persistSelection();
		this.requestUpdate();
		void this.configureChatPanel();
	}

	private async configureChatPanel(): Promise<void> {
		const remoteSession = this.remoteSession;
		if (!remoteSession || this.configuredChatSession === remoteSession) return;
		await this.updateComplete;
		const chatPanel = this.renderRoot.querySelector("pi-chat-panel") as ChatPanel | null;
		if (!chatPanel) return;
		this.configuredChatSession = remoteSession;
		await chatPanel.setAgent(asWebUiAgentSession(remoteSession), {
			onApiKeyRequired: async () => true,
			onModelSelect: this.openRemoteModelSelector,
		});
		if (chatPanel.agentInterface) {
			chatPanel.agentInterface.enableAttachments = false;
			chatPanel.agentInterface.enableModelSelector = true;
			chatPanel.agentInterface.enableThinkingSelector = true;
		}
	}

	private async syncArtifactsPanel(): Promise<void> {
		const remoteSession = this.remoteSession;
		if (!remoteSession) return;
		await this.updateComplete;
		const chatPanel = this.renderRoot.querySelector("pi-chat-panel") as ChatPanel | null;
		const artifactsPanel = chatPanel?.artifactsPanel;
		if (!artifactsPanel) return;
		await artifactsPanel.reconstructFromMessages(remoteSession.state.messages);
		artifactsPanel.onOpen?.();
		chatPanel.requestUpdate();
	}

	private async createSession(): Promise<void> {
		if (!this.selectedWorkspaceId) return;
		const { session } = await api<{ session: SessionSummary }>(
			`/api/workspaces/${encodeURIComponent(this.selectedWorkspaceId)}/sessions`,
			{ method: "POST", body: JSON.stringify({ title: "New session" }) },
		);
		await this.selectWorkspace(this.selectedWorkspaceId, { sessionId: session.id });
	}

	private openRemoteModelSelector = (): void => {
		const remoteSession = this.remoteSession;
		if (!remoteSession) return;
		const providers = [...new Set(this.models.filter((model) => model.configured).map((model) => model.provider))];
		void ModelSelector.open(
			remoteSession.state.model as Model<never>,
			(model) => {
				this.selectedModelKey = `${model.provider}/${model.id}`;
				void remoteSession.setModel({ provider: model.provider, id: model.id });
				this.requestUpdate();
			},
			providers,
		);
	};

	private async postSessionAction(action: "abort" | "stop" | "archive" | "restore"): Promise<void> {
		const session = this.selectedSession;
		if (!session) return;
		const paths = createScopedSessionPaths(this.selectedWorkspaceId, session.id);
		await api(paths[action], { method: "POST" });
		if (this.selectedWorkspaceId)
			await this.selectWorkspace(this.selectedWorkspaceId, { sessionId: this.selectedSessionId });
	}

	private async loadCatalog(): Promise<void> {
		this.packageLoading = true;
		this.packageError = "";
		this.requestUpdate();
		try {
			const params = new URLSearchParams();
			if (this.packageQuery.trim()) params.set("query", this.packageQuery.trim());
			if (this.packageType !== "all") params.set("type", this.packageType);
			const { packages } = await api<{ packages: PackageSummary[] }>(`/api/packages/catalog?${params.toString()}`);
			this.packages = packages.slice(0, 50);
		} catch (error) {
			this.packageError = error instanceof Error ? error.message : String(error);
		}
		this.packageLoading = false;
		this.requestUpdate();
	}

	private async loadInstalledPackages(): Promise<void> {
		const params = new URLSearchParams({ scope: this.packageScope });
		if (this.selectedWorkspaceId) params.set("workspaceId", this.selectedWorkspaceId);
		const { packages } = await api<{ packages: InstalledPackage[] }>(`/api/packages/installed?${params.toString()}`);
		this.installedPackages = packages;
	}

	private async loadRuntimeResources(): Promise<void> {
		if (!this.selectedWorkspaceId) {
			this.runtimeResources = EMPTY_RUNTIME_RESOURCES;
			this.resourcesError = "";
			this.resourcesLoading = false;
			this.requestUpdate();
			return;
		}
		this.resourcesLoading = true;
		this.resourcesError = "";
		this.requestUpdate();
		try {
			const params = new URLSearchParams({ workspaceId: this.selectedWorkspaceId });
			const { resources } = await api<{ resources: RuntimeResourcesResponse }>(
				`/api/runtime/resources?${params.toString()}`,
			);
			this.runtimeResources = resources;
		} catch (error) {
			this.resourcesError = error instanceof Error ? error.message : String(error);
		}
		this.resourcesLoading = false;
		this.requestUpdate();
	}

	private async installPackage(pkg: PackageSummary): Promise<void> {
		const source = pkg.installCommand.replace(/^pi install\s+/, "").trim();
		const trustText =
			pkg.risk === "privileged"
				? `${pkg.name} includes extension code and can affect the Pi runtime. Install ${source}?`
				: `Install ${source}?`;
		if (!window.confirm(trustText)) return;
		const result = await api<PackageActionEnvelope>("/api/packages/install", {
			method: "POST",
			body: JSON.stringify({ source, scope: this.packageScope, workspaceId: this.selectedWorkspaceId }),
		});
		this.recordPackageAction(result.result ?? result);
		await this.loadInstalledPackages();
		await this.loadRuntimeResources();
	}

	private async setPackageEnabled(source: string, enabled: boolean): Promise<void> {
		const path = enabled ? "/api/packages/enable" : "/api/packages/disable";
		const { packages } = await api<{ packages: InstalledPackage[] }>(path, {
			method: "POST",
			body: JSON.stringify({ source, scope: this.packageScope, workspaceId: this.selectedWorkspaceId }),
		});
		this.installedPackages = packages;
		await this.loadRuntimeResources();
	}

	private async removePackage(source: string): Promise<void> {
		if (!window.confirm(`Remove ${source} from ${this.packageScope} package settings?`)) return;
		const result = await api<PackageActionEnvelope>("/api/packages/remove", {
			method: "POST",
			body: JSON.stringify({ source, scope: this.packageScope, workspaceId: this.selectedWorkspaceId }),
		});
		this.recordPackageAction(result.result ?? result);
		await this.loadInstalledPackages();
		await this.loadRuntimeResources();
	}

	private async updatePackage(source?: string): Promise<void> {
		const result = await api<PackageActionEnvelope>("/api/packages/update", {
			method: "POST",
			body: JSON.stringify({ source, workspaceId: this.selectedWorkspaceId }),
		});
		this.recordPackageAction(result.result ?? result);
		await this.loadInstalledPackages();
		await this.loadRuntimeResources();
	}

	private async reloadPackageResources(): Promise<void> {
		const result = await api<PackageActionEnvelope>("/api/packages/reload", {
			method: "POST",
			body: JSON.stringify({ workspaceId: this.selectedWorkspaceId, sessionId: this.selectedSessionId }),
		});
		this.recordPackageAction(result.result ?? result);
		await this.loadInstalledPackages();
		await this.loadRuntimeResources();
	}

	private recordPackageAction(result: Partial<PackageActionResult>): void {
		const action = result.action || "update";
		const source = result.source || "runtime resources";
		const details = result.events?.length ? result.events.join(" | ") : `${action} completed`;
		const event: WorkbenchEvent = {
			id: `package-${Date.now()}-${this.packageActivityEvents.length}`,
			type: "package",
			title: `${action} ${this.resourceDisplayName(source)}`,
			detail: details,
			createdAt: new Date().toISOString(),
		};
		this.packageActivityEvents = [event, ...this.packageActivityEvents].slice(0, 80);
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
		return this.events.filter((event) => this.matchesActivityFilter(event)).slice(-100);
	}

	private get terminalEvents(): DaemonEvent[] {
		return this.events
			.filter((event) => {
				const payload = getAgentPayload(event);
				const name = `${payload?.toolName || ""} ${payload?.name || ""}`.toLowerCase();
				return Boolean(payload?.command || name.includes("bash") || name.includes("terminal"));
			})
			.slice(-16);
	}

	private matchesActivityFilter(event: DaemonEvent): boolean {
		if (this.activityFilter === "all") return true;
		if (this.activityFilter === "errors") return event.type === "runtime_error";
		if (event.type === "prompt_queued") return this.activityFilter === "messages";
		if (event.type !== "agent_event") return false;
		const payload = getAgentPayload(event);
		const eventType = payload?.type || "";
		const name = `${payload?.toolName || ""} ${payload?.name || ""}`.toLowerCase();
		if (this.activityFilter === "messages") return eventType.startsWith("message") || eventType.startsWith("turn");
		if (this.activityFilter === "tools") return eventType.includes("tool") || name.length > 1;
		if (this.activityFilter === "files")
			return Boolean(payload?.path) || name.includes("edit") || name.includes("write");
		return Boolean(payload?.command) || name.includes("bash") || name.includes("terminal");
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
			${this.renderExtensionUiDialog()}
		`;
	}

	private renderExtensionUiDialog(): TemplateResult {
		const request = this.extensionUiRequest;
		if (!request) return html``;
		const payload = this.extensionUiPayload(request);
		const title = payload.title || "Extension request";
		const message = payload.message || `${request.kind} request from Pi extension`;
		return html`
			<div class="modal-backdrop">
				<section class="modal" role="dialog" aria-modal="true" aria-label=${title}>
					<h2>${title}</h2>
					<div class="muted">${message}</div>
					${this.renderExtensionUiControl(request, payload)}
					<div class="modal-actions">
						<button @click=${() => void this.respondExtensionUiRequest(false)}>Cancel</button>
						<button class="primary" @click=${() => void this.respondExtensionUiRequest(this.extensionUiResponseValue(request))}>Send</button>
					</div>
				</section>
			</div>
		`;
	}

	private renderExtensionUiControl(request: ExtensionUiRequest, payload: ExtensionUiPayload): TemplateResult {
		if (request.kind === "confirm" || request.kind === "notify" || request.kind === "status") return html``;
		if (request.kind === "select") {
			return html`
				<select .value=${this.extensionUiValue} @change=${(event: Event) => {
					this.extensionUiValue = (event.target as HTMLSelectElement).value;
					this.requestUpdate();
				}}>
					${(payload.options || []).map((option) => html`<option value=${option}>${option}</option>`)}
				</select>
			`;
		}
		return html`
			<input
				.placeholder=${payload.placeholder || "Response"}
				.value=${this.extensionUiValue}
				@input=${(event: InputEvent) => {
					this.extensionUiValue = (event.target as HTMLInputElement).value;
				}}
			/>
		`;
	}

	private extensionUiResponseValue(request: ExtensionUiRequest): unknown {
		if (request.kind === "confirm" || request.kind === "notify" || request.kind === "status") return true;
		return this.extensionUiValue;
	}

	private extensionUiPayload(request: ExtensionUiRequest): ExtensionUiPayload {
		const payload = asRecord(request.payload);
		if (!payload) return {};
		const options = Array.isArray(payload.options)
			? payload.options.filter((option): option is string => typeof option === "string")
			: undefined;
		return {
			title: asString(payload.title),
			message: asString(payload.message),
			placeholder: asString(payload.placeholder),
			options,
		};
	}

	private async respondExtensionUiRequest(value: unknown): Promise<void> {
		const request = this.extensionUiRequest;
		if (!request) return;
		await api(`/api/extension-ui/${encodeURIComponent(request.id)}/respond`, {
			method: "POST",
			body: JSON.stringify({ sessionId: request.sessionId, value }),
		});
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
		return html`
			<aside class="sidebar">
				<div class="header">
					<h1>Pi Agent Web</h1>
					<button class="ghost" @click=${() => void this.loadInitial()}>Reload</button>
				</div>
				<div class="project-form">
					<input
						.placeholder=${"/path/to/project"}
						.value=${this.projectPath}
						@input=${(event: InputEvent) => {
							this.projectPath = (event.target as HTMLInputElement).value;
						}}
					/>
					<button class="primary" @click=${() => void this.createProject()}>Add project</button>
					${this.error ? html`<div class="error">${this.error}</div>` : ""}
				</div>
				<div class="nav-stack">
					${this.renderProjectNav()}
					${this.renderWorkspaceNav()}
					${this.renderSessionNav()}
				</div>
			</aside>
		`;
	}

	private renderProjectNav(): TemplateResult {
		return html`
			<section class="section">
				<div class="section-title"><span>Projects</span><span>${this.projects.length}</span></div>
				${this.projects.map(
					(project) => html`
						<button class="item ${project.id === this.selectedProjectId ? "active" : ""}" @click=${() => void this.selectProject(project.id)}>
							<div class="item-row">
								<strong class="truncate">${project.name}</strong>
								<span class="chip">project</span>
							</div>
							<div class="muted truncate">${project.path}</div>
						</button>
					`,
				)}
			</section>
		`;
	}

	private renderWorkspaceNav(): TemplateResult {
		return html`
			<section class="section">
				<div class="section-title"><span>Workspaces</span><span>${this.workspaces.length}</span></div>
				${this.workspaces.map(
					(workspace) => html`
						<button class="item ${workspace.id === this.selectedWorkspaceId ? "active" : ""}" @click=${() => void this.selectWorkspace(workspace.id)}>
							<div class="item-row">
								<strong class="truncate">${workspace.name}</strong>
								<span class="chip">${workspace.isWorktree ? "worktree" : workspace.isGit ? "git" : "folder"}</span>
							</div>
							<div class="muted truncate">${workspace.branch || workspace.path}</div>
						</button>
					`,
				)}
			</section>
		`;
	}

	private renderSessionNav(): TemplateResult {
		return html`
			<section class="section">
				<div class="section-title"><span>Sessions</span><span>${this.sessions.length}</span></div>
				<button class="primary" @click=${() => void this.createSession()} ?disabled=${!this.selectedWorkspaceId}>New session</button>
				${this.sessions.map(
					(session) => html`
						<button class="item ${session.id === this.selectedSessionId ? "active" : ""}" @click=${() => void this.selectSession(session.id)}>
							<div class="item-row">
								<strong class="truncate">${session.title}</strong>
								<span class="chip ${session.status === "streaming" ? "live" : ""}">${session.status}</span>
							</div>
							<div class="muted truncate">${session.archived ? "archived" : session.updatedAt}</div>
						</button>
					`,
				)}
			</section>
		`;
	}

	private renderChat(): TemplateResult {
		return html`
			<main class="chat">
				<div class="header">
					<div class="chat-title">
						<h2 class="truncate">${this.selectedSession?.title || "No session selected"}</h2>
						<div class="muted truncate">${this.selectedWorkspace?.path || "Add a project to begin"}</div>
					</div>
					<div class="chat-actions">
						<span class="chip ${this.selectedSession?.status === "streaming" ? "live" : ""}">${this.selectedSession?.status || "idle"}</span>
						<button class="ghost" @click=${() => this.openWorkbench("overview")}>Workbench</button>
						<button class="ghost" @click=${() => void this.postSessionAction("abort")} ?disabled=${!this.selectedSession}>Abort</button>
						<button class="ghost" @click=${() => void this.postSessionAction("stop")} ?disabled=${!this.selectedSession}>Stop</button>
					</div>
				</div>
				${this.renderCenter()}
			</main>
		`;
	}

	private renderCenter(): TemplateResult {
		if (!this.remoteSession) {
			return html`
				<section>
					${this.renderSessionOverview()}
					<div class="empty">
						<h2>${this.selectedSession ? "Loading session" : "Create or select a session"}</h2>
						<div>${this.selectedSession ? "Hydrating JSONL history." : "Use the left rail to add a project and start a Pi Agent session."}</div>
					</div>
				</section>
			`;
		}
		return html`
			<section class="agent-host">
				<pi-chat-panel></pi-chat-panel>
			</section>
		`;
	}

	private renderSessionOverview(): TemplateResult {
		if (this.sessions.length === 0) return html``;
		return html`
			<div class="overview-grid">
				${this.sessions.slice(0, 6).map(
					(session) => html`
						<button class="overview-card ${session.id === this.selectedSessionId ? "active" : ""}" @click=${() => void this.selectSession(session.id)}>
							<div class="item-row">
								<strong class="truncate">${session.title}</strong>
								<span class="chip ${session.status === "streaming" ? "live" : ""}">${session.status}</span>
							</div>
							<div class="muted truncate">${session.model || "default model"}</div>
							<div class="inline-actions">
								<span class="chip">${this.changedFileCount} files</span>
								<span class="chip">${this.activityEvents.length} events</span>
								<span class="chip">${session.archived ? "archived" : "active"}</span>
							</div>
						</button>
					`,
				)}
			</div>
		`;
	}

	private renderWorkbench(): TemplateResult {
		const tabs: Array<{ id: WorkbenchPanel; label: string }> = [
			{ id: "overview", label: "Overview" },
			{ id: "timeline", label: "Timeline" },
			{ id: "diff", label: "Diff" },
			{ id: "terminal", label: "Term" },
			{ id: "actions", label: "Actions" },
			{ id: "packages", label: "Packages" },
		];
		return html`
			<aside class="workbench">
				<div class="header">
					<h2>Agent Workbench</h2>
					<button class="ghost" @click=${() => {
						this.workbenchOpen = false;
						this.requestUpdate();
					}}>Close</button>
				</div>
				<div class="tabs">
					${tabs.map(
						(tab) => html`
							<button class=${this.workbenchPanel === tab.id ? "active" : ""} @click=${() => this.openWorkbench(tab.id)}>
								${tab.label}
							</button>
						`,
					)}
				</div>
				<div class="workbench-body">
					${this.renderWorkbenchPanel()}
				</div>
			</aside>
		`;
	}

	private openWorkbench(panel: WorkbenchPanel): void {
		this.workbenchPanel = panel;
		this.workbenchOpen = true;
		if (panel === "packages") {
			if (this.packages.length === 0 && !this.packageLoading) void this.loadCatalog();
			void this.loadRuntimeResources();
		}
		this.requestUpdate();
	}

	private renderWorkbenchPanel(): TemplateResult {
		if (this.workbenchPanel === "timeline") return this.renderTimelinePanel();
		if (this.workbenchPanel === "diff") return this.renderDiffPanel();
		if (this.workbenchPanel === "terminal") return this.renderTerminalPanel();
		if (this.workbenchPanel === "actions") return this.renderActionsPanel();
		if (this.workbenchPanel === "packages") return this.renderPackagesPanel();
		return this.renderOverviewPanel();
	}

	private renderOverviewPanel(): TemplateResult {
		const visibleFiles = [...this.files].sort((left, right) => left.name.localeCompare(right.name)).slice(0, 24);
		return html`
			<section class="panel">
				<h3>Session overview</h3>
				<div class="kv-row"><span class="muted">Status</span><span class="chip">${this.selectedSession?.status || "none"}</span></div>
				<div class="kv-row"><span class="muted">Model</span><code>${this.selectedModelKey || this.selectedSession?.model || "default Pi settings"}</code></div>
				<div class="kv-row"><span class="muted">Changed files</span><span class="chip">${this.changedFileCount}</span></div>
				<div class="kv-row"><span class="muted">Installed packages</span><span class="chip">${this.installedPackages.length}</span></div>
				<div class="kv-row"><span class="muted">Runtime resources</span><span class="chip">${this.runtimeResourceCount}</span></div>
			</section>
			<section class="panel">
				<h3>Tools / Extensions</h3>
				${this.renderRuntimeResourceList("extensions", this.runtimeResources.extensions.slice(0, 6))}
			</section>
			<section class="panel">
				<h3>Skills</h3>
				${this.renderRuntimeResourceList("skills", this.runtimeResources.skills.slice(0, 6))}
			</section>
			<section class="panel">
				<h3>Agents / Commands</h3>
				${this.renderRuntimeResourceList("agents", this.runtimeResources.agents.slice(0, 8))}
				${this.renderRuntimeResourceList("commands", this.runtimeResources.commands.slice(0, 8))}
			</section>
			<section class="panel">
				<h3>Files</h3>
				${visibleFiles.map(
					(file) => html`
						<div class="file-row">
							<span class="truncate">${file.name}</span>
							<span class="chip">${file.kind === "directory" ? "dir" : "file"}</span>
						</div>
					`,
				)}
				${visibleFiles.length === 0 ? html`<div class="muted">No files loaded.</div>` : ""}
			</section>
		`;
	}

	private renderTimelinePanel(): TemplateResult {
		return html`
			<section class="panel">
				<h3>Activity timeline</h3>
				<div class="timeline-filters">
					${(["all", "messages", "tools", "files", "terminal", "packages", "errors"] as ActivityFilter[]).map(
						(filter) => html`
							<button class=${this.activityFilter === filter ? "active" : ""} @click=${() => {
								this.activityFilter = filter;
								this.requestUpdate();
							}}>${filter}</button>
						`,
					)}
				</div>
				<div class="activity-list">
					${this.visiblePackageActivityEvents.map((event) => this.renderWorkbenchEvent(event))}
					${this.activityEvents.map((event) => this.renderActivityEvent(event))}
					${this.visiblePackageActivityEvents.length === 0 && this.activityEvents.length === 0 ? html`<div class="muted">No runtime activity yet.</div>` : ""}
				</div>
			</section>
		`;
	}

	private get visiblePackageActivityEvents(): WorkbenchEvent[] {
		if (this.activityFilter !== "all" && this.activityFilter !== "packages") return [];
		return this.packageActivityEvents;
	}

	private renderWorkbenchEvent(event: WorkbenchEvent): TemplateResult {
		return html`
			<div class="activity-row">
				<span class="dot live"></span>
				<div>
					<strong>${event.title}</strong>
					<div class="muted truncate">${event.detail}</div>
				</div>
			</div>
		`;
	}

	private renderActivityEvent(event: DaemonEvent): TemplateResult {
		const payload = getAgentPayload(event);
		const title = payload?.type || event.type;
		const detail =
			event.type === "prompt_queued"
				? event.prompt
				: event.type === "runtime_error"
					? event.message
					: payload?.command || payload?.toolName || payload?.name || payload?.message?.role || event.status;
		return html`
			<div class="activity-row">
				<span class="dot ${event.status === "streaming" ? "live" : ""}"></span>
				<div>
					<strong>${title}</strong>
					<div class="muted truncate">${detail}</div>
				</div>
			</div>
		`;
	}

	private renderDiffPanel(): TemplateResult {
		if (!this.diff?.available) {
			return html`<section class="panel"><h3>Diff viewer</h3><div class="muted">${this.diff?.error || "Git diff unavailable."}</div></section>`;
		}
		const selected = this.diff.files.find((file) => file.path === this.selectedDiffPath) || this.diff.files[0];
		return html`
			<section class="panel">
				<h3>Diff viewer</h3>
				<div class="diff-list">
					${this.diff.files.slice(0, 20).map((file) => this.renderDiffFileButton(file))}
				</div>
			</section>
			<section class="panel">
				${selected ? html`<strong class="truncate">${selected.path}</strong><div class="diff-body">${selected.diff || "No patch content."}</div>` : html`<div class="muted">No changed files.</div>`}
			</section>
		`;
	}

	private renderDiffFileButton(file: WorkspaceGitDiffFile): TemplateResult {
		return html`
			<button class="panel-card ${file.path === this.selectedDiffPath ? "active" : ""}" @click=${() => {
				this.selectedDiffPath = file.path;
				this.requestUpdate();
			}}>
				<div class="item-row">
					<strong class="truncate">${file.path}</strong>
					<span class="chip">${file.status}</span>
				</div>
				<div class="muted">+${file.additions} -${file.deletions}</div>
			</button>
		`;
	}

	private renderTerminalPanel(): TemplateResult {
		return html`
			<section class="panel">
				<h3>Terminal activity</h3>
				${
					this.terminalEvents.length === 0
						? html`<div class="muted">Bash/tool output will appear here when the runtime emits terminal activity.</div>`
						: this.terminalEvents.map((event) => {
								const payload = getAgentPayload(event);
								return html`<div class="terminal-body">${payload?.command || payload?.toolName || payload?.name || event.type}</div>`;
							})
				}
			</section>
		`;
	}

	private renderActionsPanel(): TemplateResult {
		return html`
			<section class="panel">
				<h3>Action palette</h3>
				${this.renderAction("New session", "Create a session in the selected workspace.", () => void this.createSession())}
				${this.renderAction("Abort run", "Stop the current turn without closing the runtime.", () => void this.postSessionAction("abort"))}
				${this.renderAction("Open packages", "Browse Pi extensions, skills, prompts, and themes.", () => this.openWorkbench("packages"))}
				${this.renderResourceActions("Extensions", this.runtimeResources.extensions)}
				${this.renderResourceActions("Skills", this.runtimeResources.skills)}
				${this.renderResourceActions("Prompts", this.runtimeResources.prompts)}
				${this.renderResourceActions("Themes", this.runtimeResources.themes)}
				${this.renderResourceActions("Agents", this.runtimeResources.agents)}
				${this.renderResourceActions("Commands", this.runtimeResources.commands)}
				${this.plugins.flatMap((plugin) =>
					plugin.actions.map((action) =>
						this.renderAction(
							action.title,
							`${plugin.name} ${action.placement} action. Server handler required.`,
							() => void this.runPluginAction(plugin.id, action.id),
						),
					),
				)}
				${this.plugins.length === 0 ? html`<div class="muted">No trusted plugin actions loaded.</div>` : ""}
			</section>
		`;
	}

	private renderResourceActions(label: string, resources: RuntimeResourceSummary[]): TemplateResult {
		return html`
			<div class="resource-section">
				<div class="section-title"><span>${label}</span><span>${resources.length}</span></div>
				${
					resources.length === 0
						? html`<div class="muted">No ${label.toLowerCase()} loaded.</div>`
						: resources.map(
								(resource) => html`
									<div class="panel-card">
										<div class="item-row">
											<strong class="truncate">${this.resourceDisplayName(resource.path)}</strong>
											<button disabled>Runtime only</button>
										</div>
										<div class="muted truncate">${resource.source}</div>
									</div>
								`,
							)
				}
			</div>
		`;
	}

	private renderAction(title: string, detail: string, action: () => void): TemplateResult {
		return html`
			<div class="panel-card">
				<div class="item-row">
					<strong>${title}</strong>
					<button @click=${action}>Run</button>
				</div>
				<div class="muted">${detail}</div>
			</div>
		`;
	}

	private async runPluginAction(pluginId: string, actionId: string): Promise<void> {
		await api(`/api/plugins/${encodeURIComponent(pluginId)}/actions/${encodeURIComponent(actionId)}`, {
			method: "POST",
			body: JSON.stringify({ workspaceId: this.selectedWorkspaceId, sessionId: this.selectedSessionId }),
		});
	}

	private renderPackagesPanel(): TemplateResult {
		return html`
			<section class="panel">
				<h3>Pi package market</h3>
				<div class="kv-row">
					<select .value=${this.packageScope} @change=${(event: Event) => {
						this.packageScope = (event.target as HTMLSelectElement).value === "global" ? "global" : "project";
						void this.loadInstalledPackages();
					}}>
						<option value="project">Project scope</option>
						<option value="global">Global scope</option>
					</select>
					<button @click=${() => void this.loadCatalog()}>Search</button>
				</div>
				<div class="inline-actions">
					<button @click=${() => void this.updatePackage()}>Update all</button>
					<button @click=${() => void this.reloadPackageResources()}>Reload resources</button>
				</div>
				<input
					.placeholder=${"Search packages"}
					.value=${this.packageQuery}
					@input=${(event: InputEvent) => {
						this.packageQuery = (event.target as HTMLInputElement).value;
					}}
				/>
				<div class="type-filters">
					${(["all", "extension", "skill", "prompt", "theme", "package"] as Array<PackageType | "all">).map(
						(type) => html`
							<button class=${this.packageType === type ? "active" : ""} @click=${() => {
								this.packageType = type;
								void this.loadCatalog();
							}}>${type}</button>
						`,
					)}
				</div>
				${this.packageError ? html`<div class="error">${this.packageError}</div>` : ""}
				${this.resourcesError ? html`<div class="error">${this.resourcesError}</div>` : ""}
			</section>
			<section class="panel">
				<h3>Runtime resources</h3>
				${this.resourcesLoading ? html`<div class="muted">Loading runtime resources...</div>` : ""}
				${this.renderRuntimeResourceList("extensions", this.runtimeResources.extensions)}
				${this.renderRuntimeResourceList("skills", this.runtimeResources.skills)}
				${this.renderRuntimeResourceList("prompts", this.runtimeResources.prompts)}
				${this.renderRuntimeResourceList("themes", this.runtimeResources.themes)}
				${this.renderRuntimeResourceList("agents", this.runtimeResources.agents)}
				${this.renderRuntimeResourceList("commands", this.runtimeResources.commands)}
			</section>
			<section class="panel">
				<h3>Installed</h3>
				${this.installedPackages.length === 0 ? html`<div class="muted">No packages installed in this scope.</div>` : ""}
				${this.installedPackages.map((pkg) => this.renderInstalledPackage(pkg))}
			</section>
			<section class="panel">
				<h3>Catalog</h3>
				${this.packageLoading ? html`<div class="muted">Loading package catalog...</div>` : ""}
				<div class="package-list">
					${this.packages.map((pkg) => this.renderCatalogPackage(pkg))}
				</div>
			</section>
		`;
	}

	private renderInstalledPackage(pkg: InstalledPackage): TemplateResult {
		return html`
			<div class="package-card">
				<div class="package-row">
					<strong class="truncate">${pkg.source}</strong>
					<span class="chip">${pkg.scope}</span>
				</div>
				<div class="inline-actions">
					<button @click=${() => void this.setPackageEnabled(pkg.source, true)}>Enable</button>
					<button @click=${() => void this.setPackageEnabled(pkg.source, false)}>Disable</button>
					<button @click=${() => void this.updatePackage(pkg.source)}>Update</button>
					<button @click=${() => void this.removePackage(pkg.source)}>Remove</button>
					<span class="chip ${pkg.enabled ? "live" : ""}">${pkg.enabled ? "enabled" : "disabled"}</span>
				</div>
				${this.renderInstalledPackageResources(pkg)}
			</div>
		`;
	}

	private renderInstalledPackageResources(pkg: InstalledPackage): TemplateResult {
		const extensions = pkg.resources.extensions ?? [];
		const skills = pkg.resources.skills ?? [];
		const prompts = pkg.resources.prompts ?? [];
		const themes = pkg.resources.themes ?? [];
		if (extensions.length + skills.length + prompts.length + themes.length === 0) {
			return html`<div class="muted">No declared resources.</div>`;
		}
		return html`
			<div class="resource-meta">
				${this.renderResourceChips("extensions", extensions)}
				${this.renderResourceChips("skills", skills)}
				${this.renderResourceChips("prompts", prompts)}
				${this.renderResourceChips("themes", themes)}
			</div>
		`;
	}

	private renderResourceChips(label: string, resources: string[]): TemplateResult[] {
		return resources.map(
			(resource) => html`<span class="chip">${label}: ${this.resourceDisplayName(resource)}</span>`,
		);
	}

	private renderRuntimeResourceList(label: string, resources: RuntimeResourceSummary[]): TemplateResult {
		return html`
			<div class="resource-section">
				<div class="section-title"><span>${label}</span><span>${resources.length}</span></div>
				<div class="resource-list">
					${
						resources.length === 0
							? html`<div class="muted">No ${label} loaded.</div>`
							: resources.map((resource) => this.renderRuntimeResource(resource))
					}
				</div>
			</div>
		`;
	}

	private renderRuntimeResource(resource: RuntimeResourceSummary): TemplateResult {
		return html`
			<div class="resource-row">
				<div class="item-row">
					<strong class="truncate">${this.resourceDisplayName(resource.path)}</strong>
					<span class="chip ${resource.enabled ? "live" : ""}">${resource.enabled ? "enabled" : "disabled"}</span>
				</div>
				<div class="resource-meta">
					<span class="chip">${resource.scope}</span>
					<span class="chip">${resource.origin}</span>
					${resource.source ? html`<span class="chip truncate">${this.resourceDisplayName(resource.source)}</span>` : ""}
				</div>
			</div>
		`;
	}

	private resourceDisplayName(value: string): string {
		const normalized = value.replace(/\\/g, "/");
		const parts = normalized.split("/").filter(Boolean);
		return parts.at(-1) || value;
	}

	private renderCatalogPackage(pkg: PackageSummary): TemplateResult {
		return html`
			<div class="package-card">
				<div class="package-row">
					<strong class="truncate">${pkg.name}</strong>
					<span class="chip ${pkg.risk === "privileged" ? "privileged" : pkg.risk === "caution" ? "danger" : ""}">${pkg.risk}</span>
				</div>
				<div class="muted">${pkg.description || "No description."}</div>
				<div class="inline-actions">
					${pkg.types.map((type) => html`<span class="chip">${type}</span>`)}
					${pkg.downloads ? html`<span class="chip">${pkg.downloads}</span>` : ""}
				</div>
				<div class="inline-actions">
					<button class="primary" @click=${() => void this.installPackage(pkg)}>Install</button>
					${pkg.npmUrl ? html`<a href=${pkg.npmUrl} target="_blank" rel="noreferrer">npm</a>` : ""}
					${pkg.repoUrl ? html`<a href=${pkg.repoUrl} target="_blank" rel="noreferrer">repo</a>` : ""}
				</div>
			</div>
		`;
	}
}

customElements.define("pi-agent-web-app", PiAgentWebApp);
