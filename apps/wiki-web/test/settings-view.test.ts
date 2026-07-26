// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import type { HealthView, PlatformApi, SettingsView } from "../src/client/api.js";
import { SettingsWorkspace } from "../src/client/components/settings-view.js";

afterEach(() => {
	document.body.replaceChildren();
});

function settingsFixture(selected: string): SettingsView {
	return {
		account: { userId: "user-1", authMode: "anonymous" },
		models: {
			available: [
				{ id: "v4-flash", label: "Flash" },
				{ id: "v4-pro", label: "Pro" },
			],
			selected,
			defaultId: "v4-flash",
		},
		quota: { dailyTokenLimit: 200_000, dailyCostLimitUsd: 2, concurrentTurnLimit: 2 },
		usageToday: { tokens: 150_000, costUsd: 0.5 },
	};
}

const HEALTH: HealthView = {
	corpusRevision: "sha256:abcdef0123456789",
	domainPack: { id: "novosense-mcu-dsp", version: "0.1.0" },
	wiki: { sections: 76 },
	runtime: { runningAgents: 1, capacity: 6 },
};

async function mounted(selected: string, saveSettings?: (modelId: string) => Promise<SettingsView>) {
	const view = new SettingsWorkspace();
	view.api = {
		getSettings: async () => settingsFixture(selected),
		saveSettings: saveSettings ?? (async (modelId: string) => settingsFixture(modelId)),
	} as unknown as PlatformApi;
	view.health = HEALTH;
	document.body.append(view);
	await vi.waitFor(() => expect(view.querySelector(".setting-select")).not.toBeNull());
	return view;
}

describe("settings workspace", () => {
	it("shows the saved model selected in the dropdown", async () => {
		const view = await mounted("v4-pro");
		const select = view.querySelector<HTMLSelectElement>(".setting-select");
		expect(select?.value).toBe("v4-pro");
		expect(select?.options.length).toBe(2);
		expect(view.textContent).toContain("v4-pro");
	});

	it("saves a model change through the api and confirms it", async () => {
		const saveSettings = vi.fn(async (modelId: string) => settingsFixture(modelId));
		const view = await mounted("v4-flash", saveSettings);

		const select = view.querySelector<HTMLSelectElement>(".setting-select");
		if (select) {
			select.value = "v4-pro";
			select.dispatchEvent(new Event("change", { bubbles: true }));
		}

		await vi.waitFor(() => expect(saveSettings).toHaveBeenCalledWith("v4-pro"));
		await vi.waitFor(() => expect(view.textContent).toContain("已保存"));
	});

	it("switches sections and renders usage meters and platform facts", async () => {
		const view = await mounted("v4-flash");

		const usageNav = [...view.querySelectorAll<HTMLButtonElement>(".settings-nav-item")].find((item) =>
			item.textContent?.includes("用量"),
		);
		usageNav?.click();
		await vi.waitFor(() => expect(view.querySelectorAll(".usage-track")).toHaveLength(2));
		expect(view.textContent).toContain("150,000");
		expect(view.textContent).toContain("$0.50 / $2.00");

		const platformNav = [...view.querySelectorAll<HTMLButtonElement>(".settings-nav-item")].find((item) =>
			item.textContent?.includes("平台状态"),
		);
		platformNav?.click();
		await vi.waitFor(() => expect(view.textContent).toContain("novosense-mcu-dsp@0.1.0"));
		expect(view.textContent).toContain("76 节");
		expect(view.textContent).toContain("1 / 6");
	});

	it("returns to the workbench from the back button", async () => {
		const view = await mounted("v4-flash");
		const onBack = vi.fn();
		view.onBack = onBack;
		view.querySelector<HTMLButtonElement>(".settings-back")?.click();
		expect(onBack).toHaveBeenCalled();
	});
});
