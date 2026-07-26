import { html, type TemplateResult } from "lit";
import type { Project, SessionSummary, Workspace } from "../../shared/types.js";

interface ProjectNavOptions {
	projects: Project[];
	workspaces: Workspace[];
	sessions: SessionSummary[];
	selectedProjectId: string;
	selectedWorkspaceId: string;
	selectedSessionId: string;
	projectPath: string;
	projectComposerOpen: boolean;
	sidebarQuery: string;
	sidebarCollapsed: boolean;
	error: string;
	onReload: () => void;
	onProjectPathChange: (path: string) => void;
	onProjectComposerToggle: (open: boolean) => void;
	onSidebarQueryChange: (query: string) => void;
	onToggleSidebar: () => void;
	onCreateProject: () => void;
	onDeleteProject: (projectId: string) => void;
	onOpenActions: () => void;
	onOpenPackages: () => void;
	onSelectProject: (projectId: string) => void;
	onSelectWorkspace: (workspaceId: string) => void;
	onSelectSession: (sessionId: string) => void;
	onSessionAction: (action: "archive" | "restore", sessionId: string) => void;
}

export function renderProjectNavigation(options: ProjectNavOptions): TemplateResult {
	const filtered = filteredNavigation(options);
	const hasQuery = Boolean(options.sidebarQuery.trim());
	const hasAnyMatch = filtered.sessions.length > 0 || filtered.workspaces.length > 0 || filtered.projects.length > 0;
	const showProjectForm =
		options.projectComposerOpen ||
		options.projects.length === 0 ||
		Boolean(options.error) ||
		Boolean(options.projectPath.trim());
	return html`
		<aside class="sidebar">
			<div class="header">
				<button
					class="sidebar-toggle"
					title=${options.sidebarCollapsed ? "Show sidebar" : "Hide sidebar"}
					aria-label=${options.sidebarCollapsed ? "Show sidebar" : "Hide sidebar"}
					aria-expanded=${options.sidebarCollapsed ? "false" : "true"}
					@click=${options.onToggleSidebar}
				>
					<span class="hamburger" aria-hidden="true"><span></span><span></span><span></span></span>
				</button>
				<div class="chat-title">
					<h1>Threads</h1>
				</div>
				<button class="sidebar-refresh" title="Refresh" aria-label="Refresh projects and sessions" @click=${options.onReload}>
					<span class="refresh-mark" aria-hidden="true"></span>
				</button>
			</div>
			<div class="thread-search">
				<span class="search-mark" aria-hidden="true"></span>
				<input
					type="search"
					.placeholder=${"Search threads..."}
					.value=${options.sidebarQuery}
					@input=${(event: InputEvent) => options.onSidebarQueryChange((event.target as HTMLInputElement).value)}
					@keydown=${(event: KeyboardEvent) => {
						if (event.key === "Escape") options.onSidebarQueryChange("");
					}}
					aria-label="Search threads"
					aria-keyshortcuts="/"
					title="Press / to search threads. Press Escape to clear."
				/>
				${
					options.sidebarQuery
						? html`
								<button class="clear-search" title="Clear search" @click=${() => options.onSidebarQueryChange("")}>
									Clear
								</button>
							`
						: ""
				}
			</div>
			${showProjectForm ? renderProjectComposer(options) : ""}
			<div class="nav-stack">
				${
					hasQuery && !hasAnyMatch
						? renderSearchEmpty(options)
						: html`
								${renderSessions(options, filtered.sessions)}
								${renderWorkspaces(options, filtered.workspaces)}
								${renderProjects(options, filtered.projects)}
							`
				}
			</div>
			<div class="sidebar-links">
				<button class="resource-link package-link" title="Packages" @click=${options.onOpenPackages}>
					<span><strong>Package Catalog</strong><span class="muted">Extensions & Skills</span></span>
				</button>
				<button class="resource-link action-link" title="Actions" @click=${options.onOpenActions}>
					<span><strong>Action Palette</strong><span class="muted">Commands & Tools</span></span>
				</button>
				<a class="resource-link docs-link" href="https://pi.dev/docs" target="_blank" rel="noopener noreferrer">
					<span><strong>Documentation</strong><span class="muted">Pi Docs</span></span>
				</a>
			</div>
		</aside>
	`;
}

function renderProjectComposer(options: ProjectNavOptions): TemplateResult {
	return html`
		<div class="project-form">
			<div class="connector-title">
				<span>Workspace source</span>
				<span class="muted">local</span>
			</div>
			<input
				.placeholder=${"/path/to/project"}
				.value=${options.projectPath}
				@input=${(event: InputEvent) => options.onProjectPathChange((event.target as HTMLInputElement).value)}
			/>
			<div class="inline-actions">
				<button @click=${options.onCreateProject}>Add project</button>
				<button class="ghost" @click=${options.onReload}>Reload</button>
				${
					options.projects.length > 0
						? html`<button class="ghost" @click=${() => options.onProjectComposerToggle(false)}>Close</button>`
						: ""
				}
			</div>
			${options.error ? html`<div class="error">${options.error}</div>` : ""}
		</div>
	`;
}

export function sessionArchiveAction(session: Pick<SessionSummary, "archived">): "archive" | "restore" {
	return session.archived ? "restore" : "archive";
}

export function matchesQuery(values: string[], query: string): boolean {
	const normalized = query.trim().toLowerCase();
	if (!normalized) return true;
	return values.some((value) => value.toLowerCase().includes(normalized));
}

export interface NavigationFilterInput {
	projects: Project[];
	sessions: SessionSummary[];
	workspaces: Workspace[];
	sidebarQuery: string;
}

export function filteredNavigation(options: NavigationFilterInput): {
	projects: Project[];
	sessions: SessionSummary[];
	workspaces: Workspace[];
} {
	return {
		projects: options.projects.filter((project) => matchesQuery([project.name, project.path], options.sidebarQuery)),
		sessions: options.sessions.filter((session) =>
			matchesQuery([session.title, session.status, session.model || "", session.updatedAt], options.sidebarQuery),
		),
		workspaces: options.workspaces.filter((workspace) =>
			matchesQuery([workspace.name, workspace.path, workspace.branch || ""], options.sidebarQuery),
		),
	};
}

function renderSearchEmpty(options: ProjectNavOptions): TemplateResult {
	return html`
		<div class="thread-empty">
			<strong>No matching results</strong>
			<span class="muted">No sessions, workspaces, or projects match "${options.sidebarQuery}".</span>
			<div class="inline-actions">
				<button class="ghost" @click=${() => options.onSidebarQueryChange("")}>Clear search</button>
			</div>
		</div>
	`;
}

function renderProjects(options: ProjectNavOptions, projects: Project[]): TemplateResult {
	return html`
		<section class="section">
			<div class="section-title">
				<span>Projects</span>
				<span class="section-meta">
					<span>${projects.length}</span>
					<button class="section-action" title="Add project" @click=${() => options.onProjectComposerToggle(true)}>+</button>
				</span>
			</div>
			${projects.map(
				(project) => html`
					<div
						class="item ${project.id === options.selectedProjectId ? "active" : ""}"
						@click=${() => options.onSelectProject(project.id)}
					>
						<div class="item-row">
							<strong class="truncate">${project.name}</strong>
							<span class="chip">project</span>
						</div>
						<div class="muted truncate">${project.path}</div>
						<div class="inline-actions">
							<button
								class="ghost"
								@click=${(event: Event) => {
									event.stopPropagation();
									options.onDeleteProject(project.id);
								}}
							>
								Delete
							</button>
						</div>
					</div>
				`,
			)}
		</section>
	`;
}

function renderWorkspaces(options: ProjectNavOptions, workspaces: Workspace[]): TemplateResult {
	return html`
		<section class="section">
			<div class="section-title"><span>Workspaces</span><span>${workspaces.length}</span></div>
			${workspaces.map(
				(workspace) => html`
					<button
						class="item ${workspace.id === options.selectedWorkspaceId ? "active" : ""}"
						@click=${() => options.onSelectWorkspace(workspace.id)}
					>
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

function renderSessions(options: ProjectNavOptions, sessions: SessionSummary[]): TemplateResult {
	return html`
		<section class="section">
			${
				sessions.length === 0 && !options.sidebarQuery
					? html`
							<div class="thread-empty">
								<strong>No conversations yet</strong>
								<span class="muted">Start chatting to see your threads here!</span>
							</div>
						`
					: sessions.map(
							(session) => html`
								<div
									class="item thread-item ${session.id === options.selectedSessionId ? "active" : ""}"
									@click=${() => options.onSelectSession(session.id)}
								>
									<div class="item-row">
										<strong class="truncate">${session.title}</strong>
										<button
											class="ghost thread-action"
											title=${session.archived ? "Restore session" : "Archive session"}
											aria-label=${session.archived ? "Restore session" : "Archive session"}
											@click=${(event: Event) => {
												event.stopPropagation();
												options.onSessionAction(sessionArchiveAction(session), session.id);
											}}
										>
											<span class="thread-action-dots" aria-hidden="true"><span></span><span></span><span></span></span>
										</button>
									</div>
									${renderSessionMeta(session)}
								</div>
							`,
						)
			}
		</section>
	`;
}

function renderSessionMeta(session: SessionSummary): TemplateResult {
	if (!session.archived && session.status === "idle") return html``;
	return html`
		<div class="item-row thread-meta">
			<span class="muted truncate">${sessionMetaText(session)}</span>
			${renderSessionStatus(session)}
		</div>
	`;
}

function renderSessionStatus(session: SessionSummary): TemplateResult {
	if (session.status === "idle") return html``;
	return html`<span class="chip ${session.status === "streaming" ? "live" : ""}">${session.status}</span>`;
}

// Hoisted: Intl.DateTimeFormat construction is expensive and sessionMetaText
// runs per visible session row on every sidebar render.
const SESSION_META_DATE_FORMAT = new Intl.DateTimeFormat("en-US", {
	day: "numeric",
	hour: "2-digit",
	minute: "2-digit",
	month: "short",
});

export function sessionMetaText(session: Pick<SessionSummary, "archived" | "updatedAt">): string {
	if (session.archived) return "archived";
	const date = new Date(session.updatedAt);
	if (Number.isNaN(date.getTime())) return session.updatedAt;
	return SESSION_META_DATE_FORMAT.format(date);
}
