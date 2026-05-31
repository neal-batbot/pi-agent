import { html, type TemplateResult } from "lit";
import type { Project, SessionSummary, Workspace } from "../../shared/types.js";

interface ProjectNavOptions {
	projects: Project[];
	workspaces: Workspace[];
	sessions: SessionSummary[];
	selectedProjectId: string;
	selectedWorkspaceId: string;
	selectedSessionId: string;
	selectedWorkspaceAvailable: boolean;
	projectPath: string;
	error: string;
	onReload: () => void;
	onProjectPathChange: (path: string) => void;
	onCreateProject: () => void;
	onDeleteProject: (projectId: string) => void;
	onSelectProject: (projectId: string) => void;
	onSelectWorkspace: (workspaceId: string) => void;
	onCreateSession: () => void;
	onSelectSession: (sessionId: string) => void;
	onSessionAction: (action: "archive" | "restore", sessionId: string) => void;
}

export function renderProjectNavigation(options: ProjectNavOptions): TemplateResult {
	return html`
		<aside class="sidebar">
			<div class="header">
				<h1>Pi Agent Web</h1>
				<button class="ghost" @click=${options.onReload}>Reload</button>
			</div>
			<div class="project-form">
				<input
					.placeholder=${"/path/to/project"}
					.value=${options.projectPath}
					@input=${(event: InputEvent) => options.onProjectPathChange((event.target as HTMLInputElement).value)}
				/>
				<button class="primary" @click=${options.onCreateProject}>Add project</button>
				${options.error ? html`<div class="error">${options.error}</div>` : ""}
			</div>
			<div class="nav-stack">
				${renderProjects(options)}
				${renderWorkspaces(options)}
				${renderSessions(options)}
			</div>
		</aside>
	`;
}

export function sessionArchiveAction(session: Pick<SessionSummary, "archived">): "archive" | "restore" {
	return session.archived ? "restore" : "archive";
}

function renderProjects(options: ProjectNavOptions): TemplateResult {
	return html`
		<section class="section">
			<div class="section-title"><span>Projects</span><span>${options.projects.length}</span></div>
			${options.projects.map(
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

function renderWorkspaces(options: ProjectNavOptions): TemplateResult {
	return html`
		<section class="section">
			<div class="section-title"><span>Workspaces</span><span>${options.workspaces.length}</span></div>
			${options.workspaces.map(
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

function renderSessions(options: ProjectNavOptions): TemplateResult {
	return html`
		<section class="section">
			<div class="section-title"><span>Sessions</span><span>${options.sessions.length}</span></div>
			<button class="primary" @click=${options.onCreateSession} ?disabled=${!options.selectedWorkspaceAvailable}>New session</button>
			${options.sessions.map(
				(session) => html`
					<div
						class="item ${session.id === options.selectedSessionId ? "active" : ""}"
						@click=${() => options.onSelectSession(session.id)}
					>
						<div class="item-row">
							<strong class="truncate">${session.title}</strong>
							<span class="chip ${session.status === "streaming" ? "live" : ""}">${session.status}</span>
						</div>
						<div class="muted truncate">${session.archived ? "archived" : session.updatedAt}</div>
						<div class="inline-actions">
							<button
								class="ghost"
								@click=${(event: Event) => {
									event.stopPropagation();
									options.onSessionAction(sessionArchiveAction(session), session.id);
								}}
							>
								${session.archived ? "Restore" : "Archive"}
							</button>
						</div>
					</div>
				`,
			)}
		</section>
	`;
}
