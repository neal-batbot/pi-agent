// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import type { PlatformApi } from "../src/client/api.js";
import { ChatView } from "../src/client/components/chat-view.js";
import { initialChatState, reduceRunEvent } from "../src/client/run-state.js";

const AT = "2026-07-25T00:00:00.000Z";

afterEach(() => {
	document.body.replaceChildren();
});

describe("chat view integration", () => {
	it("opens a running tool and closes it when the tool completes", async () => {
		const view = new ChatView();
		let chat = reduceRunEvent(initialChatState(), {
			type: "tool_start",
			runId: "r1",
			seq: 0,
			toolCallId: "t1",
			tool: "bash",
			argsSummary: "pwd",
			displayInput: "pwd",
			at: AT,
		});
		chat = { ...chat, run: { ...chat.run, streaming: true } };
		view.chat = chat;
		document.body.append(view);
		await view.updateComplete;

		expect(view.querySelector<HTMLDetailsElement>(".tool-trace")?.open).toBe(true);
		expect(view.querySelector<HTMLDetailsElement>(".tool-call")?.open).toBe(true);

		view.chat = reduceRunEvent(chat, {
			type: "tool_end",
			runId: "r1",
			seq: 1,
			toolCallId: "t1",
			tool: "bash",
			ok: true,
			durationMs: 5,
			truncated: false,
			outputPreview: "/repo",
			outputTruncated: false,
			at: AT,
		});
		view.chat = { ...view.chat, run: { ...view.chat.run, streaming: false } };
		await view.updateComplete;

		expect(view.querySelector<HTMLDetailsElement>(".tool-trace")?.open).toBe(false);
		expect(view.querySelector<HTMLDetailsElement>(".tool-call")?.open).toBe(false);
	});

	it("keeps failed feedback retryable instead of reporting success", async () => {
		const sendFeedback = vi.fn().mockRejectedValue(new Error("offline"));
		const view = new ChatView();
		view.api = { sendFeedback } as unknown as PlatformApi;
		view.chat = {
			messages: [],
			run: {
				runId: "r1",
				streaming: false,
				answer: "完成",
				tools: [],
				outcome: "completed",
				lastSeq: 1,
			},
		};
		document.body.append(view);
		await view.updateComplete;

		const helpful = [...view.querySelectorAll("button")].find((button) => button.textContent === "有帮助");
		helpful?.click();
		await vi.waitFor(() => expect(view.textContent).toContain("反馈提交失败，请重试。"));

		expect(view.textContent).not.toContain("反馈已记录");
		expect(helpful?.isConnected).toBe(true);
	});

	it("shows the model picker in the composer and saves a change", async () => {
		const menu = {
			available: [
				{ id: "v4-flash", label: "Flash" },
				{ id: "v4-pro", label: "Pro" },
			],
			selected: "v4-flash",
			defaultId: "v4-flash",
		};
		const saveSettings = vi.fn(async (modelId: string) => ({ models: { ...menu, selected: modelId } }));
		const view = new ChatView();
		view.api = { getSettings: async () => ({ models: menu }), saveSettings } as unknown as PlatformApi;
		view.chat = initialChatState();
		document.body.append(view);
		await vi.waitFor(() => expect(view.querySelector(".composer-model")).not.toBeNull());

		const picker = view.querySelector<HTMLSelectElement>(".composer-model");
		expect(picker?.value).toBe("v4-flash");
		if (picker) {
			picker.value = "v4-pro";
			picker.dispatchEvent(new Event("change", { bubbles: true }));
		}
		await vi.waitFor(() => expect(saveSettings).toHaveBeenCalledWith("v4-pro"));
	});

	it("hides the model picker when settings are unavailable", async () => {
		const view = new ChatView();
		view.chat = initialChatState();
		document.body.append(view);
		await view.updateComplete;
		expect(view.querySelector(".composer-model")).toBeNull();
		expect(view.querySelector(".composer-send")).not.toBeNull();
	});

	it("offers a jump-to-latest affordance when the reader scrolls away from the bottom", async () => {
		const view = new ChatView();
		view.chat = initialChatState([{ id: "m1", role: "assistant", content: "答案", createdAt: AT }]);
		document.body.append(view);
		await view.updateComplete;
		expect(view.querySelector(".jump-latest")).toBeNull();

		const transcript = view.querySelector(".transcript") as HTMLElement;
		Object.defineProperty(transcript, "scrollHeight", { value: 1000, configurable: true });
		Object.defineProperty(transcript, "clientHeight", { value: 300, configurable: true });
		transcript.scrollTop = 100;
		transcript.scrollTo = (() => {}) as Element["scrollTo"];
		transcript.dispatchEvent(new Event("scroll"));
		await view.updateComplete;

		const jump = view.querySelector<HTMLButtonElement>(".jump-latest");
		expect(jump).not.toBeNull();

		jump?.click();
		await view.updateComplete;
		expect(view.querySelector(".jump-latest")).toBeNull();
	});
});

describe("composer attachments", () => {
	it("uploads a picked file and shows it as a chip", async () => {
		const uploadAttachment = vi.fn(async (_sid: string, filename: string, content: string) => ({
			attachment: { id: "a1", filename, sizeBytes: content.length, createdAt: AT },
		}));
		const attachments: { id: string; filename: string; sizeBytes: number; createdAt: string }[] = [];
		const listAttachments = vi.fn(async () => ({ attachments }));
		const view = new ChatView();
		view.api = { uploadAttachment, listAttachments } as unknown as PlatformApi;
		view.sessionId = "session-1";
		view.chat = initialChatState();
		document.body.append(view);
		await view.updateComplete;

		attachments.push({ id: "a1", filename: "boot.log", sizeBytes: 21, createdAt: AT });
		await view.addFiles([new File(["EPWM fault at tick 42"], "boot.log")]);
		await view.updateComplete;

		expect(uploadAttachment).toHaveBeenCalledWith("session-1", "boot.log", "EPWM fault at tick 42");
		expect(view.querySelector(".attachment-chip")?.textContent).toContain("boot.log");
	});

	it("refuses an oversized file locally with a visible error", async () => {
		const uploadAttachment = vi.fn();
		const view = new ChatView();
		view.api = { uploadAttachment, listAttachments: async () => ({ attachments: [] }) } as unknown as PlatformApi;
		view.sessionId = "session-1";
		view.chat = initialChatState();
		document.body.append(view);
		await view.updateComplete;

		await view.addFiles([new File(["x".repeat(129 * 1024)], "huge.log")]);
		await view.updateComplete;

		expect(uploadAttachment).not.toHaveBeenCalled();
		expect(view.querySelector(".attachment-error")?.textContent).toContain("huge.log");
	});
});

describe("source peek", () => {
	it("opens an excerpt panel when a citation is clicked", async () => {
		const corpusFile = vi.fn(async () => ({
			path: "/corpus/NS800RT102x/manual.md",
			totalLines: 60,
			startLine: 28,
			citedFrom: 30,
			citedTo: 31,
			lines: ["line 28", "line 29", "line 30", "line 31", "line 32"],
		}));
		const view = new ChatView();
		view.api = { corpusFile } as unknown as PlatformApi;
		view.chat = initialChatState([
			{ id: "m1", role: "assistant", content: "依据 /corpus/NS800RT102x/manual.md:30-31 判断。", createdAt: AT },
		]);
		document.body.append(view);
		await view.updateComplete;

		view.querySelector<HTMLButtonElement>("button.citation")?.click();
		await vi.waitFor(() => expect(view.querySelector(".source-peek-body")).not.toBeNull());

		expect(corpusFile).toHaveBeenCalledWith("/corpus/NS800RT102x/manual.md", 30, 31);
		const cited = [...view.querySelectorAll(".source-line.cited")];
		expect(cited.map((line) => line.textContent?.trim())).toEqual(["30line 30", "31line 31"]);

		view.querySelector<HTMLButtonElement>(".source-peek-close")?.click();
		await view.updateComplete;
		expect(view.querySelector(".source-peek")).toBeNull();
	});
});
