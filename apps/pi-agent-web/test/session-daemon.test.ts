import { describe, expect, it } from "vitest";
import { INTERNAL_WORKSPACE_ACTION_RETRY_PREFIX, SessionDaemon } from "../src/sessiond/session-daemon.js";
import type { AgentRuntime, AgentRuntimeFactory } from "../src/sessiond/types.js";
import type { ModelSelection, SessionSummary, Workspace } from "../src/shared/types.js";

function createWorkspace(): Workspace {
	return {
		id: "project-1:/repo",
		projectId: "project-1",
		name: "repo",
		path: "/repo",
		isGit: true,
		isWorktree: true,
		branch: "main",
	};
}

function createSummary(workspace: Workspace): SessionSummary {
	return {
		id: "session-1",
		workspaceId: workspace.id,
		title: "Session",
		path: "/tmp/session.jsonl",
		status: "idle",
		updatedAt: "2026-05-26T00:00:00.000Z",
		archived: false,
	};
}

describe("SessionDaemon", () => {
	it("keeps one active runtime per session and broadcasts events", async () => {
		const prompts: string[] = [];
		const runtimeFactory: AgentRuntimeFactory = async (): Promise<AgentRuntime> => ({
			prompt: async (text) => {
				prompts.push(text);
			},
			setModel: async () => {},
			abort: async () => {},
			stop: async () => {},
			reload: async () => {},
		});
		const daemon = new SessionDaemon(runtimeFactory);
		const workspace = createWorkspace();
		const summary = createSummary(workspace);
		const events: string[] = [];

		daemon.subscribe(summary.id, (event) => events.push(event.type));

		await daemon.start(summary, workspace);
		await daemon.start(summary, workspace);
		await daemon.prompt(summary, workspace, "hello");

		expect(prompts).toEqual(["hello"]);
		expect(events).toContain("runtime_started");
		expect(events).toContain("prompt_queued");
		expect(events).toContain("runtime_idle");
		expect(daemon.getStatus(summary.id)).toBe("idle");
	});

	it("broadcasts events to global listeners", async () => {
		const daemon = new SessionDaemon(async () => ({
			prompt: async () => {},
			setModel: async () => {},
			abort: async () => {},
			stop: async () => {},
			reload: async () => {},
		}));
		const workspace = createWorkspace();
		const summary = createSummary(workspace);
		const events: string[] = [];

		daemon.subscribeAll((event) => events.push(event.type));
		await daemon.start(summary, workspace);
		await daemon.prompt(summary, workspace, "hello");

		expect(events).toContain("runtime_started");
		expect(events).toContain("prompt_queued");
		expect(events).toContain("runtime_idle");
	});

	it("enqueues prompts without waiting for runtime completion", async () => {
		let resolvePrompt: (() => void) | undefined;
		const prompts: string[] = [];
		const daemon = new SessionDaemon(async () => ({
			prompt: async (text) => {
				prompts.push(text);
				await new Promise<void>((resolve) => {
					resolvePrompt = resolve;
				});
			},
			setModel: async () => {},
			abort: async () => {},
			stop: async () => {},
			reload: async () => {},
		}));
		const workspace = createWorkspace();
		const summary = createSummary(workspace);
		const events: string[] = [];

		daemon.subscribe(summary.id, (event) => events.push(event.type));
		await daemon.enqueuePrompt(summary, workspace, "hello");
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(prompts).toEqual(["hello"]);
		expect(events).toContain("prompt_queued");
		expect(daemon.getStatus(summary.id)).toBe("streaming");

		resolvePrompt?.();
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(daemon.getStatus(summary.id)).toBe("idle");
		expect(events).toContain("runtime_idle");
	});

	it("enqueues prompts without waiting for runtime startup", async () => {
		let resolveFactory: ((runtime: AgentRuntime) => void) | undefined;
		const prompts: string[] = [];
		const daemon = new SessionDaemon(
			async () =>
				new Promise<AgentRuntime>((resolve) => {
					resolveFactory = resolve;
				}),
		);
		const workspace = createWorkspace();
		const summary = createSummary(workspace);
		const events: string[] = [];

		daemon.subscribe(summary.id, (event) => events.push(event.type));
		await daemon.enqueuePrompt(summary, workspace, "hello");

		expect(events).toEqual(["prompt_queued"]);
		expect(daemon.getStatus(summary.id)).toBe("streaming");
		expect(prompts).toEqual([]);

		resolveFactory?.({
			prompt: async (text) => {
				prompts.push(text);
			},
			setModel: async () => {},
			abort: async () => {},
			stop: async () => {},
			reload: async () => {},
		});
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(events).toEqual(["prompt_queued", "runtime_started", "runtime_idle"]);
		expect(prompts).toEqual(["hello"]);
		expect(daemon.getStatus(summary.id)).toBe("idle");
	});

	it("aborts an enqueued prompt before slow runtime startup can execute it", async () => {
		let resolveFactory: ((runtime: AgentRuntime) => void) | undefined;
		const prompts: string[] = [];
		const stops: string[] = [];
		const daemon = new SessionDaemon(
			async () =>
				new Promise<AgentRuntime>((resolve) => {
					resolveFactory = resolve;
				}),
		);
		const workspace = createWorkspace();
		const summary = createSummary(workspace);
		const events: string[] = [];

		daemon.subscribe(summary.id, (event) => events.push(event.type));
		await daemon.enqueuePrompt(summary, workspace, "create an html file");
		await daemon.abort(summary.id);

		expect(daemon.getStatus(summary.id)).toBe("idle");
		expect(events).toEqual(["prompt_queued", "runtime_aborted"]);

		resolveFactory?.({
			prompt: async (text) => {
				prompts.push(text);
			},
			setModel: async () => {},
			abort: async () => {},
			stop: async () => {
				stops.push("stop");
			},
			reload: async () => {},
		});
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(prompts).toEqual([]);
		expect(stops).toEqual(["stop"]);
		expect(daemon.hasRuntime(summary.id)).toBe(false);
		expect(daemon.getStatus(summary.id)).toBe("idle");
		expect(events).toEqual(["prompt_queued", "runtime_aborted"]);
	});

	it("stops an enqueued prompt before slow runtime startup can execute it", async () => {
		let resolveFactory: ((runtime: AgentRuntime) => void) | undefined;
		const prompts: string[] = [];
		const stops: string[] = [];
		const daemon = new SessionDaemon(
			async () =>
				new Promise<AgentRuntime>((resolve) => {
					resolveFactory = resolve;
				}),
		);
		const workspace = createWorkspace();
		const summary = createSummary(workspace);
		const events: string[] = [];

		daemon.subscribe(summary.id, (event) => events.push(event.type));
		await daemon.enqueuePrompt(summary, workspace, "create an html file");
		await daemon.stop(summary.id);

		expect(daemon.getStatus(summary.id)).toBe("stopped");
		expect(events).toEqual(["prompt_queued", "runtime_stopped"]);

		resolveFactory?.({
			prompt: async (text) => {
				prompts.push(text);
			},
			setModel: async () => {},
			abort: async () => {},
			stop: async () => {
				stops.push("stop");
			},
			reload: async () => {},
		});
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(prompts).toEqual([]);
		expect(stops).toEqual(["stop"]);
		expect(daemon.hasRuntime(summary.id)).toBe(false);
		expect(daemon.getStatus(summary.id)).toBe("stopped");
		expect(events).toEqual(["prompt_queued", "runtime_stopped"]);
	});

	it("broadcasts runtime errors from enqueued background prompts", async () => {
		const daemon = new SessionDaemon(async () => ({
			prompt: async () => {
				throw new Error("provider failed");
			},
			setModel: async () => {},
			abort: async () => {},
			stop: async () => {},
			reload: async () => {},
		}));
		const workspace = createWorkspace();
		const summary = createSummary(workspace);
		const errors: string[] = [];

		daemon.subscribe(summary.id, (event) => {
			if (event.type === "runtime_error") errors.push(event.message);
		});
		await daemon.enqueuePrompt(summary, workspace, "hello");
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(errors).toEqual(["provider failed"]);
		expect(daemon.getStatus(summary.id)).toBe("error");
	});

	it("retries file creation prompts when the runtime does not call a workspace action tool", async () => {
		const prompts: string[] = [];
		const daemon = new SessionDaemon(async () => ({
			prompt: async (text) => {
				prompts.push(text);
			},
			setModel: async () => {},
			abort: async () => {},
			stop: async () => {},
			reload: async () => {},
		}));
		const workspace = createWorkspace();
		const summary = createSummary(workspace);
		const errors: string[] = [];

		daemon.subscribe(summary.id, (event) => {
			if (event.type === "runtime_error") errors.push(event.message);
		});

		await expect(
			daemon.prompt(summary, workspace, "创建一个纯 HTML 单文件俄罗斯方块，保存为 tetris.html"),
		).rejects.toThrow("Workspace action required");

		expect(prompts).toHaveLength(2);
		expect(prompts[1]?.startsWith(INTERNAL_WORKSPACE_ACTION_RETRY_PREFIX)).toBe(true);
		expect(prompts[1]).toContain("Call write, edit, or artifacts now");
		expect(errors).toEqual([
			"Workspace action required, but the runtime completed without calling write, edit, or artifacts. No file or artifact was created.",
		]);
		expect(daemon.getStatus(summary.id)).toBe("error");
	});

	it("marks internal retry prompt_queued as visibility internal", async () => {
		const prompts: string[] = [];
		const promptQueuedVisibilities: Array<string> = [];
		const daemon = new SessionDaemon(async () => ({
			prompt: async (text) => {
				prompts.push(text);
			},
			setModel: async () => {},
			abort: async () => {},
			stop: async () => {},
			reload: async () => {},
		}));
		const workspace = createWorkspace();
		const summary = createSummary(workspace);

		daemon.subscribe(summary.id, (event) => {
			if (event.type === "prompt_queued") {
				promptQueuedVisibilities.push(typeof event.visibility === "string" ? event.visibility : "");
			}
		});

		await expect(
			daemon.prompt(summary, workspace, "创建一个纯 HTML 单文件俄罗斯方块，保存为 tetris.html"),
		).rejects.toThrow("Workspace action required");

		expect(prompts).toHaveLength(2);
		expect(promptQueuedVisibilities.at(0)).toBe("");
		expect(promptQueuedVisibilities.at(1)).toBe("internal");
		expect(daemon.getStatus(summary.id)).toBe("error");
	});

	it("accepts file creation prompts when a workspace action tool runs", async () => {
		let emitAction: ((toolCallId: string) => void) | undefined;
		const prompts: string[] = [];
		const daemon = new SessionDaemon(async ({ emit }) => {
			emitAction = (toolCallId: string) => {
				emit({
					type: "agent_event",
					sessionId: "session-1",
					event: {
						type: "tool_execution_end",
						toolCallId,
						toolName: "write",
						result: "Successfully wrote tetris.html",
						isError: false,
					},
					status: "streaming",
				});
			};
			return {
				prompt: async (text) => {
					prompts.push(text);
					emitAction?.("tool-1");
				},
				setModel: async () => {},
				abort: async () => {},
				stop: async () => {},
				reload: async () => {},
			};
		});
		const workspace = createWorkspace();
		const summary = createSummary(workspace);

		await daemon.prompt(summary, workspace, "创建一个纯 HTML 单文件俄罗斯方块，保存为 tetris.html");

		expect(prompts).toEqual(["创建一个纯 HTML 单文件俄罗斯方块，保存为 tetris.html"]);
		expect(daemon.getStatus(summary.id)).toBe("idle");
	});

	it("retries file creation prompts when a workspace action tool fails", async () => {
		const prompts: string[] = [];
		const daemon = new SessionDaemon(async ({ emit }) => ({
			prompt: async (text) => {
				prompts.push(text);
				emit({
					type: "agent_event",
					sessionId: "session-1",
					event: {
						type: "tool_execution_end",
						toolCallId: `tool-${prompts.length}`,
						toolName: "write",
						result: "Permission denied",
						isError: true,
					},
					status: "streaming",
				});
			},
			setModel: async () => {},
			abort: async () => {},
			stop: async () => {},
			reload: async () => {},
		}));
		const workspace = createWorkspace();
		const summary = createSummary(workspace);

		await expect(
			daemon.prompt(summary, workspace, "创建一个纯 HTML 单文件俄罗斯方块，保存为 tetris.html"),
		).rejects.toThrow("Workspace action required");

		expect(prompts).toHaveLength(2);
		expect(prompts[1]?.startsWith(INTERNAL_WORKSPACE_ACTION_RETRY_PREFIX)).toBe(true);
		expect(daemon.getStatus(summary.id)).toBe("error");
	});

	it("aborts and stops active runtimes", async () => {
		const calls: string[] = [];
		const daemon = new SessionDaemon(async () => ({
			prompt: async () => {},
			setModel: async () => {},
			abort: async () => {
				calls.push("abort");
			},
			stop: async () => {
				calls.push("stop");
			},
			reload: async () => {},
		}));
		const workspace = createWorkspace();
		const summary = createSummary(workspace);

		await daemon.start(summary, workspace);
		await daemon.abort(summary.id);
		await daemon.stop(summary.id);

		expect(calls).toEqual(["abort", "stop"]);
		expect(daemon.getStatus(summary.id)).toBe("stopped");
	});

	it("uses selected models for new runtimes and updates active runtimes", async () => {
		const selections: Array<ModelSelection | undefined> = [];
		const runtimeUpdates: ModelSelection[] = [];
		const daemon = new SessionDaemon(async ({ modelSelection }) => {
			selections.push(modelSelection);
			return {
				prompt: async () => {},
				setModel: async (selection) => {
					runtimeUpdates.push(selection);
				},
				abort: async () => {},
				stop: async () => {},
				reload: async () => {},
			};
		});
		const workspace = createWorkspace();
		const summary = createSummary(workspace);
		const model = { provider: "anthropic", id: "claude-opus-4-7" };

		await daemon.setModel(summary.id, model);
		await daemon.start(summary, workspace);
		await daemon.setModel(summary.id, { provider: "openai", id: "gpt-5.4" });

		expect(selections).toEqual([model]);
		expect(runtimeUpdates).toEqual([{ provider: "openai", id: "gpt-5.4" }]);
	});

	it("reloads active runtimes and broadcasts resource refresh events", async () => {
		const calls: string[] = [];
		const daemon = new SessionDaemon(async () => ({
			prompt: async () => {},
			setModel: async () => {},
			abort: async () => {},
			stop: async () => {},
			reload: async () => {
				calls.push("reload");
			},
		}));
		const workspace = createWorkspace();
		const summary = createSummary(workspace);
		const eventTypes: string[] = [];

		daemon.subscribe(summary.id, (event) => {
			if (event.type === "agent_event" && typeof event.event === "object" && event.event !== null) {
				const typedEvent = event.event as { type?: unknown };
				if (typeof typedEvent.type === "string") {
					eventTypes.push(typedEvent.type);
				}
			}
		});

		await daemon.start(summary, workspace);
		await daemon.reload(summary.id);

		expect(calls).toEqual(["reload"]);
		expect(eventTypes).toContain("resources_refreshed");
		expect(daemon.getStatus(summary.id)).toBe("idle");
	});

	it("does not create or reload runtimes for inactive sessions", async () => {
		let factoryCalls = 0;
		const daemon = new SessionDaemon(async () => {
			factoryCalls += 1;
			return {
				prompt: async () => {},
				setModel: async () => {},
				abort: async () => {},
				stop: async () => {},
				reload: async () => {
					throw new Error("inactive runtime should not reload");
				},
			};
		});

		await daemon.reload("inactive-session");

		expect(factoryCalls).toBe(0);
		expect(daemon.getStatus("inactive-session")).toBe("idle");
	});

	it("broadcasts extension UI requests without starting a runtime", async () => {
		let factoryCalls = 0;
		const daemon = new SessionDaemon(async () => {
			factoryCalls += 1;
			return {
				prompt: async () => {},
				setModel: async () => {},
				abort: async () => {},
				stop: async () => {},
				reload: async () => {},
			};
		});
		const events: string[] = [];

		daemon.subscribe("session-1", (event) => {
			if (event.type === "extension_ui_request") events.push(event.request.kind);
		});
		daemon.emitExtensionUiRequest({
			id: "ext-ui-1",
			sessionId: "session-1",
			kind: "confirm",
			status: "pending",
			createdAt: 1000,
			payload: { title: "Confirm" },
		});

		expect(events).toEqual(["confirm"]);
		expect(factoryCalls).toBe(0);
	});
});
