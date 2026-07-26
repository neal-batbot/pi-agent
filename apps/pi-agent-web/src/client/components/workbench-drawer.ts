import { html, type TemplateResult } from "lit";
import type {
	DaemonEvent,
	InstalledPackage,
	PluginManifest,
	PluginManifestDiagnostic,
	RuntimeResourceSummary,
	RuntimeResourcesResponse,
	SessionSummary,
	WorkbenchEvent,
	WorkspaceGitDiff,
	WorkspaceGitDiffFile,
} from "../../shared/types.js";
import { resourceDisplayName } from "../resource-display.js";
import {
	canInvokeRuntimeResource,
	type RuntimeResourceActionKind,
	runtimeResourceActionLabel,
} from "../runtime-resource-actions.js";
import {
	type ActivityFilter,
	getAgentPayload,
	getArtifactDaemonDetail,
	isArtifactDaemonEvent,
} from "../workbench-event-view.js";

export interface WorkspaceFileEntry {
	name: string;
	path: string;
	kind: "file" | "directory";
}

export interface WorkspaceGitStatus {
	available: boolean;
	branch?: string;
	lines: string[];
}

export type WorkbenchPanel = "overview" | "timeline" | "diff" | "terminal" | "artifacts" | "actions" | "packages";

interface WorkbenchDrawerOptions {
	panel: WorkbenchPanel;
	activityFilter: ActivityFilter;
	files: WorkspaceFileEntry[];
	diff: WorkspaceGitDiff | undefined;
	selectedDiffPath: string;
	selectedSession: SessionSummary | undefined;
	selectedModelKey: string;
	changedFileCount: number;
	installedPackages: InstalledPackage[];
	runtimeResourceCount: number;
	runtimeResources: RuntimeResourcesResponse;
	visibleWorkbenchEvents: WorkbenchEvent[];
	activityEvents: DaemonEvent[];
	terminalEvents: DaemonEvent[];
	plugins: PluginManifest[];
	pluginDiagnostics: PluginManifestDiagnostic[];
	packagesPanel: TemplateResult;
	onClose: () => void;
	onOpenPanel: (panel: WorkbenchPanel) => void;
	onActivityFilterChange: (filter: ActivityFilter) => void;
	onSelectDiffPath: (path: string) => void;
	onCreateSession: () => void;
	onAbortRun: () => void;
	onStopRun: () => void;
	onResumeInterruptedRun: () => void;
	onRunPluginAction: (pluginId: string, actionId: string) => void;
	onViewPluginPanel: (pluginId: string, panelId: string) => void;
	onRunRuntimeResource: (kind: RuntimeResourceActionKind, resource: RuntimeResourceSummary) => void;
}

const WORKBENCH_TABS: Array<{ id: WorkbenchPanel; label: string }> = [
	{ id: "overview", label: "Overview" },
	{ id: "timeline", label: "Timeline" },
	{ id: "diff", label: "Diff" },
	{ id: "terminal", label: "Term" },
	{ id: "artifacts", label: "Artifacts" },
	{ id: "actions", label: "Actions" },
	{ id: "packages", label: "Packages" },
];

export function renderWorkbenchDrawer(options: WorkbenchDrawerOptions): TemplateResult {
	return html`
		<aside class="workbench">
			<div class="header">
				<h2>Agent Workbench</h2>
				<button class="ghost" @click=${options.onClose}>Close</button>
			</div>
			<div class="tabs">
				${WORKBENCH_TABS.map(
					(tab) => html`
						<button class=${options.panel === tab.id ? "active" : ""} @click=${() => options.onOpenPanel(tab.id)}>
							${tab.label}
						</button>
					`,
				)}
			</div>
			<div class="workbench-body">
				${renderWorkbenchPanel(options)}
			</div>
		</aside>
	`;
}

function renderWorkbenchPanel(options: WorkbenchDrawerOptions): TemplateResult {
	if (options.panel === "timeline") return renderTimelinePanel(options);
	if (options.panel === "diff") return renderDiffPanel(options);
	if (options.panel === "terminal") return renderTerminalPanel(options);
	if (options.panel === "artifacts") return renderArtifactsPanel(options);
	if (options.panel === "actions") return renderActionsPanel(options);
	if (options.panel === "packages") return options.packagesPanel;
	return renderOverviewPanel(options);
}

function renderOverviewPanel(options: WorkbenchDrawerOptions): TemplateResult {
	const visibleFiles = [...options.files].sort((left, right) => left.name.localeCompare(right.name)).slice(0, 24);
	return html`
		<section class="panel">
			<h3>Session overview</h3>
			<div class="kv-row"><span class="muted">Status</span><span class="chip">${options.selectedSession?.status || "none"}</span></div>
			<div class="kv-row"><span class="muted">Model</span><code>${options.selectedModelKey || options.selectedSession?.model || "default Pi settings"}</code></div>
			<div class="kv-row"><span class="muted">Changed files</span><span class="chip">${options.changedFileCount}</span></div>
			<div class="kv-row"><span class="muted">Artifact events</span><span class="chip">${artifactEvents(options).length}</span></div>
			<div class="kv-row"><span class="muted">Installed packages</span><span class="chip">${options.installedPackages.length}</span></div>
			<div class="kv-row"><span class="muted">Runtime resources</span><span class="chip">${options.runtimeResourceCount}</span></div>
		</section>
		<section class="panel">
			<div class="item-row">
				<h3>Runtime resources</h3>
				<button class="text-action" @click=${() => options.onOpenPanel("actions")}>Open palette</button>
			</div>
			<div class="resource-summary-grid">
				${renderResourceSummary("Extensions", options.runtimeResources.extensions.length)}
				${renderResourceSummary("Skills", options.runtimeResources.skills.length)}
				${renderResourceSummary("Prompts", options.runtimeResources.prompts.length)}
				${renderResourceSummary("Themes", options.runtimeResources.themes.length)}
				${renderResourceSummary("Agents", options.runtimeResources.agents.length)}
				${renderResourceSummary("Commands", options.runtimeResources.commands.length)}
			</div>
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

function renderResourceSummary(label: string, count: number): TemplateResult {
	return html`
		<div class="resource-summary">
			<span class="muted">${label}</span>
			<strong>${count}</strong>
		</div>
	`;
}

function renderTimelinePanel(options: WorkbenchDrawerOptions): TemplateResult {
	return html`
		<section class="panel">
			<h3>Activity timeline</h3>
			<div class="timeline-filters">
				${(
					[
						"all",
						"messages",
						"tools",
						"files",
						"terminal",
						"artifacts",
						"packages",
						"plugins",
						"errors",
					] as ActivityFilter[]
				).map(
					(filter) => html`
						<button class=${options.activityFilter === filter ? "active" : ""} @click=${() => options.onActivityFilterChange(filter)}>
							${filter}
						</button>
					`,
				)}
			</div>
			<div class="activity-list">
				${options.visibleWorkbenchEvents.map((event) => renderWorkbenchEvent(event))}
				${options.activityEvents.map((event) => renderActivityEvent(event))}
				${
					options.visibleWorkbenchEvents.length === 0 && options.activityEvents.length === 0
						? html`<div class="muted">No runtime activity yet.</div>`
						: ""
				}
			</div>
		</section>
	`;
}

function renderWorkbenchEvent(event: WorkbenchEvent): TemplateResult {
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

function renderActivityEvent(event: DaemonEvent): TemplateResult {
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

function renderDiffPanel(options: WorkbenchDrawerOptions): TemplateResult {
	if (!options.diff?.available) {
		return html`<section class="panel"><h3>Diff viewer</h3><div class="muted">${options.diff?.error || "Git diff unavailable."}</div></section>`;
	}
	const selected = options.diff.files.find((file) => file.path === options.selectedDiffPath) || options.diff.files[0];
	return html`
		<section class="panel">
			<h3>Diff viewer</h3>
			<div class="diff-list">
				${options.diff.files.slice(0, 20).map((file) => renderDiffFileButton(file, options))}
			</div>
		</section>
		<section class="panel">
			${
				selected
					? html`<strong class="truncate">${selected.path}</strong><div class="diff-body">${selected.diff || "No patch content."}</div>`
					: html`<div class="muted">No changed files.</div>`
			}
		</section>
	`;
}

function renderDiffFileButton(file: WorkspaceGitDiffFile, options: WorkbenchDrawerOptions): TemplateResult {
	return html`
		<button class="panel-card ${file.path === options.selectedDiffPath ? "active" : ""}" @click=${() => options.onSelectDiffPath(file.path)}>
			<div class="item-row">
				<strong class="truncate">${file.path}</strong>
				<span class="chip">${file.status}</span>
			</div>
			<div class="muted">+${file.additions} -${file.deletions}</div>
		</button>
	`;
}

function renderArtifactsPanel(options: WorkbenchDrawerOptions): TemplateResult {
	const events = artifactEvents(options);
	return html`
		<section class="panel">
			<h3>Artifact activity</h3>
			${
				events.length === 0
					? html`<div class="muted">Artifact creates, updates, rewrites, deletes, and logs will appear here.</div>`
					: html`<div class="activity-list">${events.map((event) => renderWorkbenchEvent(event))}</div>`
			}
		</section>
	`;
}

function artifactEvents(options: WorkbenchDrawerOptions): WorkbenchEvent[] {
	const persisted = options.visibleWorkbenchEvents.filter((event) => event.type === "artifact");
	const live = options.activityEvents.filter(isArtifactDaemonEvent).map((event) => ({
		id: `live-artifact-${event.sessionId}-${event.status}-${event.type}`,
		type: "artifact" as const,
		title: getAgentPayload(event)?.type || event.type,
		detail: getArtifactDaemonDetail(event),
		createdAt: new Date().toISOString(),
		sessionId: event.sessionId,
	}));
	return [...persisted, ...live];
}

function renderTerminalPanel(options: WorkbenchDrawerOptions): TemplateResult {
	const persisted = options.visibleWorkbenchEvents.filter((event) => event.type === "terminal");
	return html`
		<section class="panel">
			<h3>Terminal activity</h3>
			${
				persisted.length === 0 && options.terminalEvents.length === 0
					? html`<div class="muted">Bash/tool output will appear here when the runtime emits terminal activity.</div>`
					: html`
							${persisted.map((event) => html`<div class="terminal-body">${event.detail || event.title}</div>`)}
							${options.terminalEvents.map((event) => {
								const payload = getAgentPayload(event);
								return html`<div class="terminal-body">${payload?.command || payload?.toolName || payload?.name || event.type}</div>`;
							})}
						`
			}
		</section>
	`;
}

function renderActionsPanel(options: WorkbenchDrawerOptions): TemplateResult {
	return html`
		<section class="panel">
			<h3>Action palette</h3>
			${renderAction("New Chat", "Create a chat in the selected workspace.", options.onCreateSession)}
			${renderAction("Abort run", "Stop the current turn without closing the runtime.", options.onAbortRun)}
			${renderAction("Stop run", "Stop the active runtime for this session.", options.onStopRun)}
			${renderAction("Resume interrupted run", "Requeue the last accepted prompt after a server restart.", options.onResumeInterruptedRun)}
			${renderAction("Open packages", "Browse Pi extensions, skills, prompts, and themes.", () => options.onOpenPanel("packages"))}
			${renderResourceActions("Extensions", "extension", options.runtimeResources.extensions, options)}
			${renderResourceActions("Skills", "skill", options.runtimeResources.skills, options)}
			${renderResourceActions("Prompts", "prompt", options.runtimeResources.prompts, options)}
			${renderResourceActions("Themes", "theme", options.runtimeResources.themes, options)}
			${renderResourceActions("Agents", "agent", options.runtimeResources.agents, options)}
			${renderResourceActions("Commands", "command", options.runtimeResources.commands, options)}
			${options.plugins.flatMap((plugin) =>
				plugin.actions.map((action) =>
					renderAction(
						action.title,
						`${plugin.name} ${action.placement} action. Permissions: ${action.permissions.join(", ")}.`,
						() => options.onRunPluginAction(plugin.id, action.id),
					),
				),
			)}
			${options.plugins.flatMap((plugin) =>
				plugin.panels.map(
					(panel) => html`
						<div class="panel-card">
							<div class="item-row">
								<strong class="truncate">${panel.title}</strong>
								<span class="chip privileged">trusted panel</span>
							</div>
							<div class="muted truncate">${plugin.name} ${panel.placement} panel.</div>
							${panel.description ? html`<div class="muted">${panel.description}</div>` : ""}
							<div class="resource-meta">
								<span class="chip">${panel.rendering}</span>
								${panel.permissions.map((permission) => html`<span class="chip">${permission}</span>`)}
							</div>
							<div class="inline-actions">
								<button @click=${() => options.onViewPluginPanel(plugin.id, panel.id)}>View</button>
								${panel.links.map(
									(link) => html`<a href=${link.url} target="_blank" rel="noreferrer">${link.label}</a>`,
								)}
							</div>
						</div>
					`,
				),
			)}
			${renderPluginDiagnostics(options.pluginDiagnostics)}
			${options.plugins.length === 0 ? html`<div class="muted">No trusted plugin actions loaded.</div>` : ""}
		</section>
	`;
}

function renderPluginDiagnostics(diagnostics: PluginManifestDiagnostic[]): TemplateResult {
	if (diagnostics.length === 0) return html``;
	return html`
		<div class="resource-section">
			<div class="section-title"><span>Plugin diagnostics</span><span>${diagnostics.length}</span></div>
			${diagnostics.map(
				(diagnostic) => html`
					<div class="panel-card">
						<div class="item-row">
							<strong class="truncate">${diagnostic.directory}</strong>
							<span class="chip danger">${diagnostic.severity}</span>
						</div>
						<div class="muted truncate">${diagnostic.message}</div>
					</div>
				`,
			)}
		</div>
	`;
}

function renderResourceActions(
	label: string,
	kind: RuntimeResourceActionKind,
	resources: RuntimeResourceSummary[],
	options: WorkbenchDrawerOptions,
): TemplateResult {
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
									<strong class="truncate">${resourceDisplayName(resource.path)}</strong>
									<button
										?disabled=${!canInvokeRuntimeResource(kind, resource)}
										@click=${() => options.onRunRuntimeResource(kind, resource)}
									>
										${runtimeResourceActionLabel(kind, resource)}
									</button>
								</div>
								<div class="muted truncate">${resource.source}</div>
							</div>
						`,
						)
			}
		</div>
	`;
}

function renderAction(title: string, detail: string, action: () => void): TemplateResult {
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
