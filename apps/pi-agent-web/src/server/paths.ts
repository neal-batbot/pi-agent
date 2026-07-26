import { homedir } from "node:os";
import { join } from "node:path";

export function getDataDir(): string {
	return process.env.PI_AGENT_WEB_DATA_DIR || join(homedir(), ".pi-agent-web");
}

export function getProjectsFile(): string {
	return process.env.PI_AGENT_WEB_PROJECTS_FILE || join(getDataDir(), "projects.json");
}

export function getArchivedSessionsFile(): string {
	return join(getDataDir(), "archived-sessions.json");
}

export function getSessionMetadataFile(): string {
	return join(getDataDir(), "session-metadata.json");
}

export function getPackageJobsFile(): string {
	return join(getDataDir(), "package-jobs.json");
}

export function getPackageCatalogCacheFile(): string {
	return join(getDataDir(), "package-catalog-cache.json");
}

export function getWorkbenchEventsFile(): string {
	return join(getDataDir(), "workbench-events.jsonl");
}
