import { describe, expect, it } from "vitest";
import {
	installPackageFromPanel,
	removePackageFromPanel,
	setPackageEnabledFromPanel,
	updatePackageFromPanel,
} from "../src/client/package-mutation-client.js";
import type { InstalledPackage, PackageActionResult, PackageSummary } from "../src/shared/types.js";

describe("package mutation client", () => {
	it("does not send install requests when trust confirmation is rejected", async () => {
		const calls: Array<{ path: string; init?: RequestInit }> = [];

		await expect(
			installPackageFromPanel({
				confirmPrompt: () => false,
				packageScope: "project",
				pkg: createPackage({ installCommand: "pi install npm:demo" }),
				workspaceId: "workspace-1",
				post: async (path, init) => {
					calls.push({ path, init });
					return {};
				},
			}),
		).resolves.toEqual({ status: "skipped" });

		expect(calls).toEqual([]);
	});

	it("posts confirmed package installs with trustAccepted through the package API", async () => {
		const calls: Array<{ path: string; init?: RequestInit }> = [];
		const prompts: string[] = [];
		const result: PackageActionResult = {
			action: "install",
			source: "npm:demo",
			scope: "project",
			events: ["queued"],
		};

		await expect(
			installPackageFromPanel({
				confirmPrompt: (message) => {
					prompts.push(message);
					return true;
				},
				packageScope: "project",
				pkg: createPackage({ installCommand: "pi install npm:demo" }),
				workspaceId: "workspace-1",
				post: async (path, init) => {
					calls.push({ path, init });
					return { result };
				},
			}),
		).resolves.toEqual({ status: "operation", envelope: { result } });

		expect(prompts).toEqual(["Install npm:demo?"]);
		expect(calls).toEqual([
			{
				path: "/api/packages/install",
				init: {
					method: "POST",
					body: JSON.stringify({
						source: "npm:demo",
						scope: "project",
						workspaceId: "workspace-1",
						trustAccepted: true,
					}),
				},
			},
		]);
	});

	it("uses explicit privileged trust text for extension packages", async () => {
		const prompts: string[] = [];

		await installPackageFromPanel({
			confirmPrompt: (message) => {
				prompts.push(message);
				return false;
			},
			packageScope: "project",
			pkg: createPackage({ name: "pi-ext", risk: "privileged", installCommand: "pi install npm:pi-ext" }),
			workspaceId: "workspace-1",
		});

		expect(prompts).toEqual(["pi-ext includes extension code and can affect the Pi runtime. Install npm:pi-ext?"]);
	});

	it("posts remove and update package mutations with confirmation text", async () => {
		const calls: Array<{ path: string; init?: RequestInit }> = [];
		const prompts: string[] = [];
		const post = async (path: string, init?: RequestInit) => {
			calls.push({ path, init });
			return { result: { action: "update", source: "npm:demo", scope: "project", events: ["done"] } };
		};

		await removePackageFromPanel({
			confirmPrompt: (message) => {
				prompts.push(message);
				return true;
			},
			packageScope: "project",
			source: "npm:demo",
			workspaceId: "workspace-1",
			post,
		});
		await updatePackageFromPanel({
			confirmPrompt: (message) => {
				prompts.push(message);
				return true;
			},
			packageScope: "project",
			source: "npm:demo",
			workspaceId: "workspace-1",
			post,
		});

		expect(prompts).toEqual(["Remove npm:demo from project package settings?", "Update npm:demo?"]);
		expect(calls.map((call) => call.path)).toEqual(["/api/packages/remove", "/api/packages/update"]);
	});

	it("updates package enabled state after explicit confirmation", async () => {
		const installed: InstalledPackage[] = [
			{ source: "npm:demo", scope: "project", resources: { skills: ["skill.md"] }, enabled: false },
		];
		const result: PackageActionResult = {
			action: "enable",
			source: "npm:demo",
			scope: "project",
			events: ["enabled"],
		};

		await expect(
			setPackageEnabledFromPanel({
				confirmPrompt: () => true,
				enabled: true,
				packageScope: "project",
				source: "npm:demo",
				workspaceId: "workspace-1",
				post: async () => ({ packages: installed, result }),
			}),
		).resolves.toEqual({ status: "settings-updated", packages: installed, result });
	});
});

function createPackage(overrides: Partial<PackageSummary> = {}): PackageSummary {
	return {
		name: "pi-demo",
		description: "Demo package",
		types: ["skill"],
		installCommand: "pi install npm:pi-demo",
		risk: "low",
		riskReason: "No privileged extension resources were detected.",
		...overrides,
	};
}
