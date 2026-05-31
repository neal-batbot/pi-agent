import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type {
	PluginAction,
	PluginLabel,
	PluginLink,
	PluginManifest,
	PluginManifestDiagnostic,
	PluginManifestResponse,
	PluginPanel,
	PluginPermission,
} from "../shared/types.js";

const PLUGIN_PERMISSIONS: PluginPermission[] = [
	"readWorkspace",
	"readSession",
	"runSessionPrompt",
	"requestExtensionUi",
];

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function readString(record: Record<string, unknown>, key: string): string {
	const value = record[key];
	if (typeof value !== "string" || !value.trim()) {
		throw new Error(`Plugin manifest field "${key}" must be a non-empty string`);
	}
	return value.trim();
}

function readPanels(value: unknown): PluginPanel[] {
	if (value === undefined) return [];
	if (!Array.isArray(value)) throw new Error("Plugin manifest panels must be an array");
	return value.map((panel) => {
		if (!isRecord(panel)) throw new Error("Plugin manifest panel must be an object");
		const placement = panel.placement;
		if (placement !== "workspace" && placement !== "session") {
			throw new Error("Plugin manifest panel placement must be workspace or session");
		}
		return {
			id: readString(panel, "id"),
			title: readString(panel, "title"),
			placement,
			trustLevel: readTrustLevel(panel, "Plugin manifest panel"),
			permissions: readPermissions(panel.permissions, "Plugin manifest panel"),
			rendering: readPanelRendering(panel),
			description: readOptionalString(panel.description, "Plugin manifest panel description"),
			links: readLinks(panel.links),
		};
	});
}

function readActions(value: unknown): PluginAction[] {
	if (value === undefined) return [];
	if (!Array.isArray(value)) throw new Error("Plugin manifest actions must be an array");
	return value.map((action) => {
		if (!isRecord(action)) throw new Error("Plugin manifest action must be an object");
		const placement = action.placement;
		if (placement !== "workspace" && placement !== "session") {
			throw new Error("Plugin manifest action placement must be workspace or session");
		}
		const trustLevel = readTrustLevel(action, "Plugin manifest action");
		const permissions = readPermissions(action.permissions, "Plugin manifest action");
		const prompt = action.prompt;
		if (prompt !== undefined && (typeof prompt !== "string" || !prompt.trim())) {
			throw new Error("Plugin manifest action prompt must be a non-empty string");
		}
		if (typeof prompt === "string" && !permissions.includes("runSessionPrompt")) {
			throw new Error("Plugin manifest action with prompt must request runSessionPrompt permission");
		}
		return {
			id: readString(action, "id"),
			title: readString(action, "title"),
			placement,
			trustLevel,
			permissions,
			prompt: typeof prompt === "string" ? prompt.trim() : undefined,
		};
	});
}

function readLabels(value: unknown): PluginLabel[] {
	if (value === undefined) return [];
	if (!Array.isArray(value)) throw new Error("Plugin manifest labels must be an array");
	return value.map((label) => {
		if (!isRecord(label)) throw new Error("Plugin manifest label must be an object");
		return { id: readString(label, "id"), title: readString(label, "title") };
	});
}

function readLinks(value: unknown): PluginLink[] {
	if (value === undefined) return [];
	if (!Array.isArray(value)) throw new Error("Plugin manifest panel links must be an array");
	return value.map((link) => {
		if (!isRecord(link)) throw new Error("Plugin manifest panel link must be an object");
		const url = readString(link, "url");
		if (!isSafePluginLinkUrl(url)) throw new Error("Plugin manifest panel link url must be http or https");
		return {
			label: readString(link, "label"),
			url,
		};
	});
}

export function validatePluginManifest(value: unknown): PluginManifest {
	if (!isRecord(value)) {
		throw new Error("Plugin manifest must be an object");
	}
	if (value.apiVersion !== 1) {
		throw new Error("Plugin manifest apiVersion must be 1");
	}
	return {
		id: readString(value, "id"),
		name: readString(value, "name"),
		apiVersion: 1,
		panels: readPanels(value.panels),
		actions: readActions(value.actions),
		labels: readLabels(value.labels),
	};
}

function readTrustLevel(record: Record<string, unknown>, context: string): "trusted" {
	if (record.trustLevel !== "trusted") {
		throw new Error(`${context} trustLevel must be trusted`);
	}
	return "trusted";
}

function readPanelRendering(record: Record<string, unknown>): "manifest" {
	if (record.rendering === undefined || record.rendering === "manifest") return "manifest";
	throw new Error("Plugin manifest panel rendering must be manifest");
}

function readOptionalString(value: unknown, field: string): string | undefined {
	if (value === undefined) return undefined;
	if (typeof value !== "string" || !value.trim()) throw new Error(`${field} must be a non-empty string`);
	return value.trim();
}

function readPermissions(value: unknown, context: string): PluginPermission[] {
	if (!Array.isArray(value) || value.length === 0) {
		throw new Error(`${context} permissions must be a non-empty array`);
	}
	return value.map((permission) => {
		if (!isPluginPermission(permission)) {
			throw new Error(`${context} permission must be one of ${PLUGIN_PERMISSIONS.join(", ")}`);
		}
		return permission;
	});
}

function isPluginPermission(value: unknown): value is PluginPermission {
	return typeof value === "string" && PLUGIN_PERMISSIONS.includes(value as PluginPermission);
}

function isSafePluginLinkUrl(value: string): boolean {
	try {
		const url = new URL(value);
		return url.protocol === "https:" || url.protocol === "http:";
	} catch {
		return false;
	}
}

export async function loadPluginManifests(pluginDir: string): Promise<PluginManifest[]> {
	const response = await loadPluginManifestResponse(pluginDir);
	return response.plugins;
}

export async function loadPluginManifestResponse(pluginDir: string): Promise<PluginManifestResponse> {
	try {
		const entries = await readdir(pluginDir, { withFileTypes: true });
		const manifests: PluginManifest[] = [];
		const diagnostics: PluginManifestDiagnostic[] = [];
		for (const entry of entries) {
			if (!entry.isDirectory()) continue;
			const manifestPath = join(pluginDir, entry.name, "manifest.json");
			try {
				manifests.push(validatePluginManifest(JSON.parse(await readFile(manifestPath, "utf8"))));
			} catch (error) {
				diagnostics.push({
					directory: entry.name,
					manifestPath,
					severity: "error",
					message: error instanceof Error ? error.message : String(error),
				});
			}
		}
		return { plugins: manifests, diagnostics };
	} catch {
		return { plugins: [], diagnostics: [] };
	}
}
