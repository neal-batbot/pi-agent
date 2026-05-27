import { access, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import {
	DefaultPackageManager,
	getAgentDir,
	type PackageManager,
	type ResolvedResource,
	SettingsManager,
} from "@earendil-works/pi-coding-agent";
import type {
	InstalledPackage,
	PackageActionResult,
	PackageRisk,
	PackageScope,
	PackageSummary,
	PackageType,
	RuntimeResourceSummary,
	RuntimeResourcesResponse,
} from "../shared/types.js";

const PI_PACKAGE_TYPES = ["extension", "skill", "prompt", "theme", "package"] as const;

export interface PackageCatalogQuery {
	query?: string;
	type?: PackageType;
	page?: number;
}

export interface PackageInstallRequest {
	source: string;
	scope: PackageScope;
	workspacePath?: string;
	filters?: {
		extensions?: string[];
		skills?: string[];
		prompts?: string[];
		themes?: string[];
	};
}

interface PiSettings {
	packages?: PiPackageEntry[];
}

type PiPackageEntry =
	| string
	| {
			source?: string;
			extensions?: string[];
			skills?: string[];
			prompts?: string[];
			themes?: string[];
	  };

export function getGlobalPiSettingsFile(): string {
	return join(homedir(), ".pi", "agent", "settings.json");
}

export function getProjectPiSettingsFile(workspacePath: string): string {
	return join(workspacePath, ".pi", "settings.json");
}

export async function fetchPackageCatalog(query: PackageCatalogQuery = {}): Promise<PackageSummary[]> {
	const url = new URL("https://pi.dev/packages");
	if (query.query) url.searchParams.set("name", query.query);
	if (query.type) url.searchParams.set("type", query.type);
	if (query.page && query.page > 1) url.searchParams.set("page", String(query.page));
	const response = await fetch(url);
	if (!response.ok) throw new Error(`Failed to fetch Pi package catalog: ${response.status}`);
	const packages = parseCatalogHtml(await response.text());
	const normalizedQuery = query.query?.trim().toLowerCase();
	return packages.filter((pkg) => {
		const matchesQuery =
			!normalizedQuery ||
			pkg.name.toLowerCase().includes(normalizedQuery) ||
			pkg.description.toLowerCase().includes(normalizedQuery);
		const matchesType = !query.type || pkg.types.includes(query.type);
		return matchesQuery && matchesType;
	});
}

export function parseCatalogHtml(html: string): PackageSummary[] {
	const normalized = html.replace(/\s+/g, " ");
	const blocks = normalized.split(/<h3[^>]*>/i).slice(1);
	return blocks.reduce<PackageSummary[]>((packages, block) => {
		const heading = stripTags(block.split(/<\/h3>/i)[0] || "").trim();
		const name = heading.replace(/^#+\s*/, "").trim();
		if (!name) return packages;
		const beforeInstall = block.split(/\$ pi install /i)[0] || block;
		const text = stripTags(beforeInstall).replace(/\s+/g, " ").trim();
		const description =
			text
				.replace(name, "")
				.trim()
				.split(/ npm | repo | report | package | extension | skill | prompt | theme /i)[0]
				?.trim() || "";
		const types = PI_PACKAGE_TYPES.filter((type) => new RegExp(`\\b${type}\\b`, "i").test(text));
		const installSource = (block.match(/\$ pi install ([^<`]+)/i)?.[1] || `npm:${name}`).trim();
		const npmUrl = block.match(/href="([^"]*npmjs\.com[^"]*)"/i)?.[1];
		const repoUrl = block.match(/href="([^"]*github\.com[^"]*)"/i)?.[1];
		packages.push({
			name,
			description,
			types: types.length > 0 ? types : ["package"],
			downloads: text.match(/([0-9.]+[KM]?\s*\/mo)/i)?.[1],
			publishedAt: text.match(/\b(\d+[mhdw] ago|\d+mo ago)\b/i)?.[1],
			installCommand: `pi install ${installSource}`.replace(/\s+/g, " ").trim(),
			npmUrl,
			repoUrl,
			risk: classifyPackageRisk(types.length > 0 ? types : ["package"]),
		});
		return packages;
	}, []);
}

export function classifyPackageRisk(types: readonly PackageType[]): PackageRisk {
	if (types.includes("extension")) return "privileged";
	if (types.includes("skill") || types.includes("prompt")) return "caution";
	return "low";
}

export function createPackageManager(workspacePath: string | undefined): PackageManager {
	const cwd = workspacePath || process.cwd();
	const settingsManager = SettingsManager.create(cwd, getAgentDir());
	return new DefaultPackageManager({ cwd, agentDir: getAgentDir(), settingsManager });
}

export function listInstalledPackagesFromManager(
	packageManager: PackageManager,
	scope: PackageScope,
): InstalledPackage[] {
	const expectedScope = scope === "global" ? "user" : "project";
	return packageManager
		.listConfiguredPackages()
		.filter((pkg) => pkg.scope === expectedScope)
		.map((pkg) => ({
			source: pkg.source.startsWith(".") ? pkg.installedPath || pkg.source : pkg.source,
			scope,
			resources: {},
			enabled: true,
			manifest: { filtered: pkg.filtered, installedPath: pkg.installedPath },
		}));
}

export async function listInstalledPackagesFromSettings(
	settingsFile: string,
	scope: PackageScope,
): Promise<InstalledPackage[]> {
	const settings = await readPiSettings(settingsFile);
	return (settings.packages || []).reduce<InstalledPackage[]>((installed, entry) => {
		if (typeof entry === "string") {
			installed.push({ source: entry, scope, resources: {}, enabled: true });
			return installed;
		}
		if (!entry.source) return installed;
		installed.push({
			source: entry.source,
			scope,
			resources: {
				extensions: entry.extensions,
				skills: entry.skills,
				prompts: entry.prompts,
				themes: entry.themes,
			},
			enabled: !isDisabledEntry(entry),
			manifest: entry,
		});
		return installed;
	}, []);
}

export async function listInstalledPackages(scope: PackageScope, workspacePath?: string): Promise<InstalledPackage[]> {
	return listInstalledPackagesFromManager(createPackageManager(workspacePath), scope);
}

export async function setPackageEnabled(
	settingsFile: string,
	source: string,
	scope: PackageScope,
	enabled: boolean,
): Promise<InstalledPackage[]> {
	const settings = await readPiSettings(settingsFile);
	const nextPackages = (settings.packages || []).map((entry) => {
		if (typeof entry === "string") {
			if (entry !== source) return entry;
			return enabled ? entry : { source: entry, extensions: [], skills: [], prompts: [], themes: [] };
		}
		if (entry.source !== source) return entry;
		return enabled ? { source } : { ...entry, extensions: [], skills: [], prompts: [], themes: [] };
	});
	await writePiSettings(settingsFile, { ...settings, packages: nextPackages });
	return listInstalledPackagesFromSettings(settingsFile, scope);
}

export async function installPackageWithManager(
	packageManager: PackageManager,
	request: PackageInstallRequest,
): Promise<PackageActionResult> {
	const events: string[] = [];
	packageManager.setProgressCallback((event) => {
		events.push([event.type, event.action, event.source, event.message].filter(Boolean).join(":"));
	});
	await packageManager.installAndPersist(request.source, { local: request.scope === "project" });
	return { action: "install", source: request.source, scope: request.scope, events };
}

export async function removePackageWithManager(
	packageManager: PackageManager,
	request: PackageInstallRequest,
): Promise<PackageActionResult> {
	const events: string[] = [];
	packageManager.setProgressCallback((event) => {
		events.push([event.type, event.action, event.source, event.message].filter(Boolean).join(":"));
	});
	const removed = await packageManager.removeAndPersist(request.source, { local: request.scope === "project" });
	return { action: "remove", source: request.source, scope: request.scope, removed, events };
}

export async function updatePackageWithManager(
	packageManager: PackageManager,
	source: string | undefined,
): Promise<PackageActionResult> {
	const events: string[] = [];
	packageManager.setProgressCallback((event) => {
		events.push([event.type, event.action, event.source, event.message].filter(Boolean).join(":"));
	});
	await packageManager.update(source);
	return { action: "update", source, events };
}

export async function installPackage(request: PackageInstallRequest): Promise<PackageActionResult> {
	return installPackageWithManager(createPackageManager(request.workspacePath), request);
}

export async function removePackage(request: PackageInstallRequest): Promise<PackageActionResult> {
	return removePackageWithManager(createPackageManager(request.workspacePath), request);
}

export async function updatePackage(workspacePath: string | undefined, source?: string): Promise<PackageActionResult> {
	return updatePackageWithManager(createPackageManager(workspacePath), source);
}

export async function resolveRuntimeResourcesWithManager(
	packageManager: PackageManager,
): Promise<RuntimeResourcesResponse> {
	const resolved = await packageManager.resolve(async () => "skip");
	const directoryResources = await resolveDirectoryResources(packageManager);
	return {
		extensions: resolved.extensions.map(toRuntimeResourceSummary),
		skills: resolved.skills.map(toRuntimeResourceSummary),
		prompts: resolved.prompts.map(toRuntimeResourceSummary),
		themes: resolved.themes.map(toRuntimeResourceSummary),
		agents: directoryResources.agents,
		commands: directoryResources.commands,
	};
}

export async function resolveRuntimeResources(workspacePath: string | undefined): Promise<RuntimeResourcesResponse> {
	return resolveRuntimeResourcesWithManager(createPackageManager(workspacePath));
}

async function readPiSettings(settingsFile: string): Promise<PiSettings> {
	if (!(await exists(settingsFile))) return {};
	const parsed = JSON.parse(await readFile(settingsFile, "utf8")) as unknown;
	if (!isRecord(parsed)) return {};
	const packages = Array.isArray(parsed.packages) ? parsed.packages.filter(isPiPackageEntry) : undefined;
	return { ...parsed, packages } as PiSettings;
}

async function writePiSettings(settingsFile: string, settings: PiSettings): Promise<void> {
	await mkdir(dirname(settingsFile), { recursive: true });
	await writeFile(settingsFile, `${JSON.stringify(settings, null, "\t")}\n`);
}

async function exists(path: string): Promise<boolean> {
	try {
		await access(path);
		return true;
	} catch {
		return false;
	}
}

function isPiPackageEntry(value: unknown): value is PiPackageEntry {
	if (typeof value === "string") return true;
	if (!isRecord(value)) return false;
	if (value.source !== undefined && typeof value.source !== "string") return false;
	return ["extensions", "skills", "prompts", "themes"].every((key) => {
		const item = value[key];
		return item === undefined || (Array.isArray(item) && item.every((entry) => typeof entry === "string"));
	});
}

function isDisabledEntry(entry: Exclude<PiPackageEntry, string>): boolean {
	return ["extensions", "skills", "prompts", "themes"].every((key) => {
		const value = entry[key as keyof typeof entry];
		return Array.isArray(value) && value.length === 0;
	});
}

function stripTags(value: string): string {
	return value.replace(/<[^>]*>/g, " ");
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

async function resolveDirectoryResources(packageManager: PackageManager): Promise<{
	agents: RuntimeResourceSummary[];
	commands: RuntimeResourceSummary[];
}> {
	const configuredPackages = packageManager.listConfiguredPackages();
	const nested = await Promise.all(
		configuredPackages.map(async (pkg) => {
			if (!pkg.installedPath) return { agents: [], commands: [] };
			const source = pkg.source;
			const scope = pkg.scope;
			return {
				agents: await listMarkdownResources(join(pkg.installedPath, "agents"), source, scope),
				commands: await listMarkdownResources(join(pkg.installedPath, "commands"), source, scope),
			};
		}),
	);
	return {
		agents: nested.flatMap((item) => item.agents),
		commands: nested.flatMap((item) => item.commands),
	};
}

async function listMarkdownResources(
	dir: string,
	source: string,
	scope: "user" | "project" | "temporary",
): Promise<RuntimeResourceSummary[]> {
	if (!(await isDirectory(dir))) return [];
	const entries = await readdir(dir, { withFileTypes: true });
	const nested = await Promise.all(
		entries.map(async (entry) => {
			const path = join(dir, entry.name);
			if (entry.isDirectory()) return listMarkdownResources(path, source, scope);
			if (!entry.isFile() || !entry.name.endsWith(".md")) return [];
			return [
				{
					path,
					enabled: true,
					source,
					scope,
					origin: "directory" as const,
					baseDir: dir,
				},
			];
		}),
	);
	return nested.flat();
}

async function isDirectory(path: string): Promise<boolean> {
	try {
		return (await stat(path)).isDirectory();
	} catch {
		return false;
	}
}

function toRuntimeResourceSummary(resource: ResolvedResource): RuntimeResourceSummary {
	return {
		path: resource.path,
		enabled: resource.enabled,
		source: resource.metadata.source,
		scope: resource.metadata.scope,
		origin: resource.metadata.origin,
		baseDir: resource.metadata.baseDir,
	};
}
