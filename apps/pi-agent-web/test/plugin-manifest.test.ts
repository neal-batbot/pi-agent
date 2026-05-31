import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadPluginManifestResponse, validatePluginManifest } from "../src/server/plugin-manifest.js";

describe("plugin manifest", () => {
	it("accepts trusted Pi Agent Web plugin contributions", () => {
		const manifest = validatePluginManifest({
			id: "info",
			name: "Info",
			apiVersion: 1,
			panels: [
				{
					id: "workspace-info",
					title: "Info",
					placement: "workspace",
					trustLevel: "trusted",
					permissions: ["readWorkspace"],
					rendering: "manifest",
					description: "Shows workspace information.",
					links: [{ label: "Docs", url: "https://example.com/docs" }],
				},
			],
			actions: [
				{
					id: "summarize",
					title: "Summarize",
					placement: "session",
					trustLevel: "trusted",
					permissions: ["readSession", "runSessionPrompt"],
					prompt: "Summarize the current session.",
				},
			],
			labels: [{ id: "mcu", title: "MCU" }],
		});

		expect(manifest.panels).toMatchObject([
			{
				id: "workspace-info",
				rendering: "manifest",
				description: "Shows workspace information.",
				links: [{ label: "Docs", url: "https://example.com/docs" }],
			},
		]);
		expect(manifest.actions).toMatchObject([
			{
				id: "summarize",
				permissions: ["readSession", "runSessionPrompt"],
				prompt: "Summarize the current session.",
			},
		]);
		expect(manifest.labels).toHaveLength(1);
	});

	it("rejects invalid plugin api versions", () => {
		expect(() =>
			validatePluginManifest({
				id: "bad",
				name: "Bad",
				apiVersion: 2,
			}),
		).toThrow("apiVersion");
	});

	it("requires action trust metadata", () => {
		expect(() =>
			validatePluginManifest({
				id: "bad-action",
				name: "Bad Action",
				apiVersion: 1,
				actions: [{ id: "refresh", title: "Refresh", placement: "workspace" }],
			}),
		).toThrow("trustLevel");
	});

	it("rejects empty executable prompts", () => {
		expect(() =>
			validatePluginManifest({
				id: "bad-prompt",
				name: "Bad Prompt",
				apiVersion: 1,
				actions: [
					{
						id: "summarize",
						title: "Summarize",
						placement: "session",
						trustLevel: "trusted",
						permissions: ["runSessionPrompt"],
						prompt: " ",
					},
				],
			}),
		).toThrow("prompt");
	});

	it("requires executable prompt actions to declare runSessionPrompt permission", () => {
		expect(() =>
			validatePluginManifest({
				id: "bad-permission",
				name: "Bad Permission",
				apiVersion: 1,
				actions: [
					{
						id: "summarize",
						title: "Summarize",
						placement: "session",
						trustLevel: "trusted",
						permissions: ["readSession"],
						prompt: "Summarize the current session.",
					},
				],
			}),
		).toThrow("runSessionPrompt");
	});

	it("rejects executable plugin panel renderers and unsafe links", () => {
		expect(() =>
			validatePluginManifest({
				id: "bad-panel",
				name: "Bad Panel",
				apiVersion: 1,
				panels: [
					{
						id: "custom",
						title: "Custom",
						placement: "workspace",
						trustLevel: "trusted",
						permissions: ["readWorkspace"],
						rendering: "script",
					},
				],
			}),
		).toThrow("rendering");

		expect(() =>
			validatePluginManifest({
				id: "bad-link",
				name: "Bad Link",
				apiVersion: 1,
				panels: [
					{
						id: "custom",
						title: "Custom",
						placement: "workspace",
						trustLevel: "trusted",
						permissions: ["readWorkspace"],
						links: [{ label: "Local", url: "file:///tmp/demo" }],
					},
				],
			}),
		).toThrow("http or https");
	});

	it("returns diagnostics for invalid local plugin manifests without hiding valid plugins", async () => {
		const pluginDir = await mkdtemp(join(tmpdir(), "pi-agent-web-plugin-manifests-"));
		await mkdir(join(pluginDir, "valid"), { recursive: true });
		await mkdir(join(pluginDir, "invalid"), { recursive: true });
		await writeFile(
			join(pluginDir, "valid", "manifest.json"),
			JSON.stringify({
				id: "valid",
				name: "Valid",
				apiVersion: 1,
				actions: [
					{
						id: "summarize",
						title: "Summarize",
						placement: "session",
						trustLevel: "trusted",
						permissions: ["runSessionPrompt"],
						prompt: "Summarize the session.",
					},
				],
			}),
		);
		await writeFile(
			join(pluginDir, "invalid", "manifest.json"),
			JSON.stringify({
				id: "invalid",
				name: "Invalid",
				apiVersion: 2,
			}),
		);

		await expect(loadPluginManifestResponse(pluginDir)).resolves.toEqual({
			plugins: [
				expect.objectContaining({
					id: "valid",
					name: "Valid",
				}),
			],
			diagnostics: [
				expect.objectContaining({
					directory: "invalid",
					severity: "error",
					message: "Plugin manifest apiVersion must be 1",
				}),
			],
		});
	});
});
