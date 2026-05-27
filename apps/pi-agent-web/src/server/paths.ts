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

export function getPackageAuditFile(): string {
	return join(getDataDir(), "package-audit.jsonl");
}
