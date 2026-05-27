import { describe, expect, it } from "vitest";
import { validatePluginManifest } from "../src/server/plugin-manifest.js";

describe("plugin manifest", () => {
	it("accepts trusted Pi Agent Web plugin contributions", () => {
		const manifest = validatePluginManifest({
			id: "info",
			name: "Info",
			apiVersion: 1,
			panels: [{ id: "workspace-info", title: "Info", placement: "workspace" }],
			actions: [{ id: "refresh", title: "Refresh", placement: "workspace", trustLevel: "trusted" }],
			labels: [{ id: "mcu", title: "MCU" }],
		});

		expect(manifest.panels).toHaveLength(1);
		expect(manifest.actions).toHaveLength(1);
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
});
