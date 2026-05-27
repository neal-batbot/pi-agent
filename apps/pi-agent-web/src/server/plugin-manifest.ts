import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { PluginAction, PluginLabel, PluginManifest, PluginPanel } from "../shared/types.js";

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
		if (action.trustLevel !== "trusted") {
			throw new Error("Plugin manifest action trustLevel must be trusted");
		}
		return { id: readString(action, "id"), title: readString(action, "title"), placement, trustLevel: "trusted" };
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

export async function loadPluginManifests(pluginDir: string): Promise<PluginManifest[]> {
	try {
		const entries = await readdir(pluginDir, { withFileTypes: true });
		const manifests: PluginManifest[] = [];
		for (const entry of entries) {
			if (!entry.isDirectory()) continue;
			const manifestPath = join(pluginDir, entry.name, "manifest.json");
			try {
				manifests.push(validatePluginManifest(JSON.parse(await readFile(manifestPath, "utf8"))));
			} catch {
				// Invalid local plugins are skipped; diagnostics can be added to the UI later.
			}
		}
		return manifests;
	} catch {
		return [];
	}
}
