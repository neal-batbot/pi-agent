import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DefaultPackageManager, SettingsManager } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import {
	classifyPackageRisk,
	installPackageWithManager,
	listInstalledPackagesFromManager,
	listInstalledPackagesFromSettings,
	parseCatalogHtml,
	removePackageWithManager,
	resolveRuntimeResourcesWithManager,
	updatePackageWithManager,
} from "../src/server/package-market.js";

describe("package market", () => {
	it("parses package catalog cards from pi.dev package HTML", () => {
		const packages = parseCatalogHtml(`
			<h3><a href="/packages/pi-subagents">pi-subagents</a></h3>
			<p>Pi extension for delegating tasks to subagents</p>
			<p>nicopreme 99.8K/mo 4d ago</p>
			<p>extension skill prompt</p>
			<a href="https://www.npmjs.com/package/pi-subagents">npm</a>
			<a href="https://github.com/nicopreme/pi-subagents">repo</a>
			<code>$ pi install npm:pi-subagents </code>
		`);

		expect(packages).toEqual([
			expect.objectContaining({
				name: "pi-subagents",
				types: ["extension", "skill", "prompt"],
				installCommand: "pi install npm:pi-subagents",
				risk: "privileged",
			}),
		]);
	});

	it("classifies extensions as privileged and skills as caution", () => {
		expect(classifyPackageRisk(["extension"])).toBe("privileged");
		expect(classifyPackageRisk(["skill"])).toBe("caution");
		expect(classifyPackageRisk(["theme"])).toBe("low");
	});

	it("maps configured packages from the coding-agent package manager", () => {
		const settingsManager = SettingsManager.inMemory({ packages: ["npm:pi-subagents"] });
		settingsManager.setProjectPackages([{ source: "npm:pi-dev-workflow", skills: [] }]);
		const packageManager = new DefaultPackageManager({
			cwd: "/workspace",
			agentDir: "/agent",
			settingsManager,
		});

		expect(listInstalledPackagesFromManager(packageManager, "global")).toEqual([
			expect.objectContaining({ source: "npm:pi-subagents", scope: "global", enabled: true }),
		]);
		expect(listInstalledPackagesFromManager(packageManager, "project")).toEqual([
			expect.objectContaining({ source: "npm:pi-dev-workflow", scope: "project", enabled: true }),
		]);
	});

	it("installs and removes local packages through the coding-agent package manager", async () => {
		const packageDir = await mkdtemp(join(tmpdir(), "pi-agent-web-local-package-"));
		const settingsManager = SettingsManager.inMemory();
		const packageManager = new DefaultPackageManager({
			cwd: packageDir,
			agentDir: join(packageDir, "agent"),
			settingsManager,
		});

		const installed = await installPackageWithManager(packageManager, {
			source: packageDir,
			scope: "project",
			workspacePath: packageDir,
		});
		expect(installed).toMatchObject({ action: "install", source: packageDir, scope: "project" });
		expect(listInstalledPackagesFromManager(packageManager, "project")).toEqual([
			expect.objectContaining({ source: packageDir, scope: "project" }),
		]);

		const removed = await removePackageWithManager(packageManager, {
			source: packageDir,
			scope: "project",
			workspacePath: packageDir,
		});
		expect(removed).toMatchObject({ action: "remove", source: packageDir, removed: true });
		expect(listInstalledPackagesFromManager(packageManager, "project")).toEqual([]);
	});

	it("routes updates through the coding-agent package manager", async () => {
		const settingsManager = SettingsManager.inMemory();
		const packageManager = new DefaultPackageManager({
			cwd: "/workspace",
			agentDir: "/agent",
			settingsManager,
		});

		await expect(updatePackageWithManager(packageManager, undefined)).resolves.toMatchObject({ action: "update" });
	});

	it("resolves runtime resources through the coding-agent package manager", async () => {
		const workspaceDir = await mkdtemp(join(tmpdir(), "pi-agent-web-runtime-resources-"));
		const agentDir = join(workspaceDir, "agent");
		const packageDir = join(workspaceDir, "packages", "pi-subagents");
		const extensionDir = join(workspaceDir, ".pi", "extensions");
		const skillDir = join(workspaceDir, ".pi", "skills", "review");
		const agentsDir = join(packageDir, "agents");
		const commandsDir = join(packageDir, "commands");
		await mkdir(extensionDir, { recursive: true });
		await mkdir(skillDir, { recursive: true });
		await mkdir(agentsDir, { recursive: true });
		await mkdir(commandsDir, { recursive: true });
		await writeFile(join(extensionDir, "index.ts"), "export default {};\n");
		await writeFile(join(skillDir, "SKILL.md"), "---\nname: review\n---\nReview workflow\n");
		await writeFile(join(agentsDir, "reviewer.md"), "---\nname: reviewer\n---\nReview agent\n");
		await writeFile(join(commandsDir, "legacy-command.md"), "Legacy command\n");
		const settingsManager = SettingsManager.inMemory();
		settingsManager.setProjectExtensionPaths(["extensions"]);
		settingsManager.setProjectSkillPaths(["skills"]);
		settingsManager.setProjectPackages([packageDir]);
		const packageManager = new DefaultPackageManager({
			cwd: workspaceDir,
			agentDir,
			settingsManager,
		});

		const resources = await resolveRuntimeResourcesWithManager(packageManager);

		expect(resources.extensions).toContainEqual(
			expect.objectContaining({ enabled: true, origin: "top-level", scope: "project", source: "local" }),
		);
		expect(resources.skills).toContainEqual(
			expect.objectContaining({ enabled: true, origin: "top-level", scope: "project", source: "local" }),
		);
		expect(resources.agents).toContainEqual(
			expect.objectContaining({ path: join(agentsDir, "reviewer.md"), origin: "directory", source: packageDir }),
		);
		expect(resources.commands).toContainEqual(
			expect.objectContaining({
				path: join(commandsDir, "legacy-command.md"),
				origin: "directory",
				source: packageDir,
			}),
		);
	});

	it("lists installed packages from Pi settings", async () => {
		const dir = await mkdtemp(join(tmpdir(), "pi-agent-web-packages-"));
		const settingsFile = join(dir, "settings.json");
		await writeFile(
			settingsFile,
			JSON.stringify({
				packages: [
					"npm:pi-subagents",
					{
						source: "npm:pi-dev-workflow",
						extensions: ["extensions/*.ts"],
						skills: [],
					},
				],
			}),
		);

		const installed = await listInstalledPackagesFromSettings(settingsFile, "project");

		expect(installed).toEqual([
			expect.objectContaining({ source: "npm:pi-subagents", scope: "project", enabled: true }),
			expect.objectContaining({
				source: "npm:pi-dev-workflow",
				scope: "project",
				resources: { extensions: ["extensions/*.ts"], skills: [] },
			}),
		]);
		expect(await readFile(settingsFile, "utf8")).toContain("pi-subagents");
	});
});
