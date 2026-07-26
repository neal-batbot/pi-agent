// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { WikiApp } from "../src/client/app.js";

afterEach(() => {
	document.body.replaceChildren();
	vi.unstubAllGlobals();
	window.localStorage.clear();
});

function json(payload: unknown): Response {
	return { ok: true, json: async () => payload } as Response;
}

describe("workbench shell", () => {
	it("keeps the active session in the central navigator and the conversation in the main panel", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn((input: string | URL) => {
				const path = String(input);
				if (path.endsWith("/api/health")) {
					return Promise.resolve(
						json({
							domainPack: { id: "mcu", version: "0.1.0" },
							corpusRevision: "sha256:abc",
							runtime: { runningAgents: 0, capacity: 2 },
							wiki: { sections: 0 },
						}),
					);
				}
				if (path.endsWith("/api/sessions")) {
					return Promise.resolve(
						json({
							sessions: [
								{
									id: "session-1",
									title: "PWM 死区",
									corpusRevision: "sha256:abc",
									createdAt: "2026-07-26T10:00:00.000Z",
									updatedAt: "2026-07-26T11:00:00.000Z",
								},
							],
						}),
					);
				}
				return Promise.resolve(
					json({
						session: {
							id: "session-1",
							title: "PWM 死区",
							corpusRevision: "sha256:abc",
							createdAt: "2026-07-26T10:00:00.000Z",
							updatedAt: "2026-07-26T11:00:00.000Z",
						},
						messages: [],
					}),
				);
			}),
		);

		const app = new WikiApp();
		document.body.append(app);

		await vi.waitFor(() => expect(app.querySelector(".main-panel")).not.toBeNull());
		expect(app.querySelector(".app-rail")).not.toBeNull();
		expect(app.querySelector(".navigator")).not.toBeNull();
		expect(app.querySelector(".session-group button")?.textContent).toContain("PWM 死区");
		expect(app.querySelector(".main-header")?.textContent).toContain("PWM 死区");

		app.querySelector<HTMLButtonElement>(".compact-menu")?.click();
		await vi.waitFor(() => expect(app.querySelector(".navigator")?.hasAttribute("data-open")).toBe(true));
	});

	it("switches the central navigator to the Wiki browser without changing the active session", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn((input: string | URL) => {
				const path = String(input);
				if (path.endsWith("/api/health"))
					return Promise.resolve(
						json({
							domainPack: { id: "mcu", version: "0.1.0" },
							corpusRevision: "sha256:abc",
							runtime: { runningAgents: 0, capacity: 2 },
							wiki: { sections: 0 },
						}),
					);
				if (path.endsWith("/api/sessions")) return Promise.resolve(json({ sessions: [] }));
				if (path.endsWith("/api/wiki"))
					return Promise.resolve(json({ revision: { commit: "abc" }, pageIds: ["pwm-deadband"] }));
				return Promise.resolve(
					json({
						page: {
							pageId: "pwm-deadband",
							frontmatter: { title: "PWM", sources: [], corpusRevision: "sha256:abc", updatedAt: "2026-07-26" },
							body: "内容",
						},
					}),
				);
			}),
		);

		const app = new WikiApp();
		document.body.append(app);
		await vi.waitFor(() => expect(app.querySelector(".app-rail")).not.toBeNull());

		const wikiButton = [...app.querySelectorAll<HTMLButtonElement>(".rail-nav button")].find((button) =>
			button.textContent?.includes("知识库"),
		);
		wikiButton?.click();
		await vi.waitFor(() => expect(app.querySelector("wiki-browser")).not.toBeNull());
		expect(app.querySelector("wiki-browser")?.querySelector(".pages")).not.toBeNull();
	});

	it("collapses the rail, enters focus mode, and resets the navigator width from the sash", async () => {
		window.localStorage.setItem("wiki.navigatorWidth", "400");
		vi.stubGlobal(
			"fetch",
			vi.fn((input: string | URL) => {
				const path = String(input);
				if (path.endsWith("/api/health"))
					return Promise.resolve(
						json({
							domainPack: { id: "mcu", version: "0.1.0" },
							corpusRevision: "sha256:abc",
							runtime: { runningAgents: 0, capacity: 2 },
							wiki: { sections: 0 },
						}),
					);
				return Promise.resolve(json({ sessions: [] }));
			}),
		);

		const app = new WikiApp();
		document.body.append(app);
		await vi.waitFor(() => expect(app.querySelector(".app-rail")).not.toBeNull());
		expect(app.style.getPropertyValue("--navigator-width")).toBe("400px");

		app.querySelector<HTMLButtonElement>(".rail-toggle")?.click();
		await vi.waitFor(() => expect(app.hasAttribute("data-rail-collapsed")).toBe(true));

		window.dispatchEvent(new KeyboardEvent("keydown", { key: "b", metaKey: true, cancelable: true }));
		await vi.waitFor(() => expect(app.hasAttribute("data-rail-collapsed")).toBe(false));

		window.dispatchEvent(new KeyboardEvent("keydown", { key: ".", metaKey: true, cancelable: true }));
		await vi.waitFor(() => expect(app.hasAttribute("data-focus-mode")).toBe(true));

		app.querySelector<HTMLElement>(".panel-sash")?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
		await vi.waitFor(() => expect(app.style.getPropertyValue("--navigator-width")).toBe("320px"));
		expect(window.localStorage.getItem("wiki.navigatorWidth")).toBeNull();
	});

	it("deletes a session from its row and focuses the session filter with mod+k", async () => {
		const requests: Array<{ path: string; method: string }> = [];
		vi.stubGlobal(
			"fetch",
			vi.fn((input: string | URL, init?: RequestInit) => {
				const path = String(input);
				const method = init?.method ?? "GET";
				requests.push({ path, method });
				if (path.endsWith("/api/health"))
					return Promise.resolve(
						json({
							domainPack: { id: "mcu", version: "0.1.0" },
							corpusRevision: "sha256:abc",
							runtime: { runningAgents: 0, capacity: 2 },
							wiki: { sections: 3 },
						}),
					);
				if (method === "DELETE") return Promise.resolve(json({ deleted: true }));
				if (path.endsWith("/api/sessions"))
					return Promise.resolve(
						json({
							sessions: [
								{
									id: "session-1",
									title: "PWM 死区",
									corpusRevision: "sha256:abc",
									createdAt: "2026-07-26T10:00:00.000Z",
									updatedAt: "2026-07-26T11:00:00.000Z",
								},
							],
						}),
					);
				return Promise.resolve(
					json({
						session: {
							id: "session-1",
							title: "PWM 死区",
							corpusRevision: "sha256:abc",
							createdAt: "2026-07-26T10:00:00.000Z",
							updatedAt: "2026-07-26T11:00:00.000Z",
						},
						messages: [],
					}),
				);
			}),
		);

		const app = new WikiApp();
		document.body.append(app);
		await vi.waitFor(() => expect(app.querySelector(".session-row")).not.toBeNull());

		window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, cancelable: true }));
		await vi.waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toBe("筛选会话"));

		app.querySelector<HTMLButtonElement>(".session-delete")?.click();
		await vi.waitFor(() =>
			expect(
				requests.some((entry) => entry.method === "DELETE" && entry.path.endsWith("/api/sessions/session-1")),
			).toBe(true),
		);
	});
});
