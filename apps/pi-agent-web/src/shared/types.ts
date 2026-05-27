import type { AgentMessage } from "@earendil-works/pi-web-ui";

export type SessionStatus = "idle" | "streaming" | "stopped" | "error";

export interface Project {
	id: string;
	name: string;
	path: string;
	createdAt: string;
	updatedAt: string;
}

export interface Workspace {
	id: string;
	projectId: string;
	name: string;
	path: string;
	branch?: string;
	isGit: boolean;
	isWorktree: boolean;
}

export interface SessionSummary {
	id: string;
	workspaceId: string;
	title: string;
	path: string;
	status: SessionStatus;
	model?: string;
	updatedAt: string;
	archived: boolean;
}

export interface WorkspaceGitDiffFile {
	path: string;
	status: "added" | "modified" | "deleted" | "renamed" | "copied" | "untracked" | "unknown";
	additions: number;
	deletions: number;
	diff: string;
}

export interface WorkspaceGitDiff {
	available: boolean;
	branch?: string;
	files: WorkspaceGitDiffFile[];
	error?: string;
}

export interface ModelSummary {
	provider: string;
	id: string;
	name: string;
	contextWindow: number;
	maxTokens: number;
	reasoning: boolean;
	supportsImages: boolean;
	configured: boolean;
}

export interface ModelSelection {
	provider: string;
	id: string;
}

export type PackageType = "package" | "extension" | "skill" | "prompt" | "theme";
export type PackageRisk = "low" | "caution" | "privileged";
export type PackageScope = "project" | "global";

export interface PackageSummary {
	name: string;
	description: string;
	types: PackageType[];
	downloads?: string;
	publishedAt?: string;
	installCommand: string;
	npmUrl?: string;
	repoUrl?: string;
	reportUrl?: string;
	risk: PackageRisk;
}

export interface InstalledPackage {
	source: string;
	scope: PackageScope;
	resources: {
		extensions?: string[];
		skills?: string[];
		prompts?: string[];
		themes?: string[];
	};
	enabled: boolean;
	manifest?: unknown;
	installedAt?: string;
}

export interface PackageActionResult {
	action: "install" | "remove" | "update" | "reload";
	source?: string;
	scope?: PackageScope;
	removed?: boolean;
	events: string[];
}

export interface WorkbenchEvent {
	id: string;
	type: "message" | "tool" | "file" | "terminal" | "package" | "error";
	title: string;
	detail: string;
	createdAt: string;
}

export type ExtensionUiRequestKind = "select" | "confirm" | "input" | "notify" | "status";
export type ExtensionUiRequestStatus = "pending" | "responded";

export interface ExtensionUiRequest {
	id: string;
	sessionId: string;
	kind: ExtensionUiRequestKind;
	status: ExtensionUiRequestStatus;
	createdAt: number;
	expiresAt?: number;
	payload?: unknown;
}

export interface RuntimeResourceSummary {
	path: string;
	enabled: boolean;
	source: string;
	scope: "user" | "project" | "temporary";
	origin: "package" | "top-level" | "directory";
	baseDir?: string;
}

export interface RuntimeResourcesResponse {
	extensions: RuntimeResourceSummary[];
	skills: RuntimeResourceSummary[];
	prompts: RuntimeResourceSummary[];
	themes: RuntimeResourceSummary[];
	agents: RuntimeResourceSummary[];
	commands: RuntimeResourceSummary[];
}

export interface SessionHistoryResponse {
	sessionId: string;
	messages: AgentMessage[];
	model?: ModelSelection;
	thinkingLevel: string;
	status: SessionStatus;
}

export interface PluginPanel {
	id: string;
	title: string;
	placement: "workspace" | "session";
}

export interface PluginAction {
	id: string;
	title: string;
	placement: "workspace" | "session";
	trustLevel: "trusted";
}

export interface PluginActionRequest {
	workspaceId?: string;
	sessionId?: string;
}

export interface PluginLabel {
	id: string;
	title: string;
}

export interface PluginManifest {
	id: string;
	name: string;
	apiVersion: 1;
	panels: PluginPanel[];
	actions: PluginAction[];
	labels: PluginLabel[];
}

export type DaemonEvent =
	| { type: "runtime_started"; sessionId: string; status: SessionStatus }
	| { type: "prompt_queued"; sessionId: string; prompt: string; status: SessionStatus }
	| { type: "runtime_aborted"; sessionId: string; status: SessionStatus }
	| { type: "runtime_stopped"; sessionId: string; status: SessionStatus }
	| { type: "runtime_error"; sessionId: string; message: string; status: SessionStatus }
	| { type: "extension_ui_request"; sessionId: string; request: ExtensionUiRequest; status: SessionStatus }
	| { type: "agent_event"; sessionId: string; event: unknown; status: SessionStatus };
