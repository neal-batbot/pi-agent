import type { Pool } from "pg";
import { insertMemoryAccess, insertToolCall, updateToolCallFinish } from "./db.js";
import type { NormalizedObservation } from "./types.js";
import { makeId, nowIso, safeJsonParse } from "./utils.js";

type RawRow = {
	id: string;
	thread_id: string;
	seq: number;
	event_type: string;
	payload: any;
	created_at: string;
};

type ThreadMeta = {
	id: string;
	source_agent: string;
	title: string | null;
	user_goal: string | null;
	cwd: string | null;
	git_branch: string | null;
	git_sha: string | null;
};

type DynamicToolSummary = {
	name: string;
	namespace: string | null;
	description: string | null;
	defer_loading: boolean | null;
	input_schema?: unknown;
	position?: number | null;
	source?: string | null;
};

type GoalSummary = {
	goal_id: string | null;
	objective: string | null;
	status: string | null;
	token_budget: number | null;
	tokens_used: number | null;
	time_used_seconds: number | null;
};

type SpawnEdgeSummary = {
	parent_thread_id: string | null;
	child_thread_id: string | null;
	status: string | null;
};

function summarizeTokenTelemetry(tokenCount: Record<string, unknown>): Record<string, unknown> {
	if (Object.keys(tokenCount).length === 0) return {};
	const info = asRecord(tokenCount.info);
	const rateLimits = asRecord(tokenCount.rate_limits);
	const primary = asRecord(rateLimits.primary);
	const secondary = asRecord(rateLimits.secondary);

	const summary: Record<string, unknown> = {};
	if (Object.keys(info).length > 0) {
		summary.info = info;
	}
	if (Object.keys(rateLimits).length > 0) {
		summary.rate_limits = {
			limit_id: rateLimits.limit_id ?? null,
			plan_type: rateLimits.plan_type ?? null,
			limit_name: rateLimits.limit_name ?? null,
			rate_limit_reached_type: rateLimits.rate_limit_reached_type ?? null,
			primary,
			secondary,
			credits: rateLimits.credits ?? null,
		};
	}
	if (tokenCount.type !== undefined) {
		summary.type = tokenCount.type;
	}
	return summary;
}

export async function normalizeThreads(pool: Pool, threadId?: string): Promise<void> {
	const threads = threadId
		? [{ id: threadId }]
		: (
				await pool.query<{
					id: string;
				}>("select id from threads order by started_at desc")
			).rows;

	for (const thread of threads) {
		await normalizeThread(pool, thread.id);
	}
}

function asRecord(value: unknown): Record<string, unknown> {
	return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function asArray(value: unknown): unknown[] {
	return Array.isArray(value) ? value : [];
}

function normalizeText(value: unknown): string {
	if (typeof value !== "string") return "";
	return value.replace(/\s+/g, " ").trim();
}

function extractResponseMessageText(payload: Record<string, unknown>): string {
	const content = asArray(payload.content);
	const parts = content
		.map((item) => {
			const record = asRecord(item);
			if (record.type === "output_text" && typeof record.text === "string") {
				return record.text;
			}
			return "";
		})
		.filter(Boolean);
	return normalizeText(parts.join("\n"));
}

function extractResponseMessageContent(payload: Record<string, unknown>): Record<string, unknown>[] {
	return asArray(payload.content).map((item) => asRecord(item));
}

function parseFunctionArguments(value: unknown): unknown {
	if (typeof value !== "string") return value ?? {};
	const parsed = safeJsonParse(value);
	return parsed ?? value;
}

function summarizeDynamicTool(tool: Record<string, unknown>): DynamicToolSummary {
	return {
		name: String(tool.name ?? ""),
		namespace: tool.namespace == null ? null : String(tool.namespace),
		description: tool.description == null ? null : String(tool.description),
		defer_loading:
			typeof tool.deferLoading === "boolean"
				? tool.deferLoading
				: typeof tool.defer_loading === "boolean"
					? tool.defer_loading
					: null,
		input_schema: tool.input_schema ?? null,
		position: typeof tool.position === "number" ? tool.position : null,
		source: tool.source == null ? null : String(tool.source),
	};
}

function summarizeBaseInstructions(value: unknown): Record<string, unknown> {
	const text = asRecord(value).text;
	if (typeof text !== "string" || !text.trim()) return {};
	return {
		text_preview: text.slice(0, 1200),
		text_length: text.length,
	};
}

function pickKeys(record: Record<string, unknown>, keys: string[]): Record<string, unknown> {
	const result: Record<string, unknown> = {};
	for (const key of keys) {
		if (record[key] !== undefined) {
			result[key] = record[key];
		}
	}
	return result;
}

function buildObservation(params: {
	lastUserInput: string | null;
	dialogue: string[];
	threadMeta: ThreadMeta | null;
	sessionMeta: Record<string, unknown>;
	turnContext: Record<string, unknown>;
	taskStarted: Record<string, unknown>;
	tokenCount: Record<string, unknown>;
	dynamicTools: DynamicToolSummary[];
	goals: GoalSummary[];
	spawnEdges: SpawnEdgeSummary[];
}): NormalizedObservation {
	const workspaceContext: Record<string, unknown> = {};
	const envContext: Record<string, unknown> = {};
	const toolContext: Record<string, unknown> = {};
	const externalContext: Record<string, unknown> = {};

	const cwd =
		params.threadMeta?.cwd ??
		(typeof params.sessionMeta.cwd === "string" ? params.sessionMeta.cwd : null) ??
		(typeof params.turnContext.cwd === "string" ? params.turnContext.cwd : null);
	if (cwd) workspaceContext.cwd = cwd;

	if (params.threadMeta?.git_branch) workspaceContext.git_branch = params.threadMeta.git_branch;
	if (params.threadMeta?.git_sha) workspaceContext.git_sha = params.threadMeta.git_sha;
	if (typeof params.sessionMeta.source === "string") workspaceContext.source = params.sessionMeta.source;
	if (typeof params.sessionMeta.originator === "string") workspaceContext.originator = params.sessionMeta.originator;
	if (typeof params.sessionMeta.cli_version === "string")
		workspaceContext.cli_version = params.sessionMeta.cli_version;
	if (typeof params.sessionMeta.model_provider === "string") {
		workspaceContext.model_provider = params.sessionMeta.model_provider;
	}
	if (params.threadMeta?.source_agent) workspaceContext.source_agent = params.threadMeta.source_agent;
	if (Object.keys(asRecord(params.sessionMeta.git)).length > 0) {
		workspaceContext.git = asRecord(params.sessionMeta.git);
	}

	for (const key of [
		"current_date",
		"timezone",
		"approval_policy",
		"sandbox_policy",
		"permission_profile",
		"model",
		"personality",
		"collaboration_mode",
		"realtime_active",
		"effort",
		"turn_id",
		"summary",
		"truncation_policy",
		"user_instructions",
		"developer_instructions",
	]) {
		if (params.turnContext[key] !== undefined) {
			envContext[key] = params.turnContext[key];
		}
	}

	for (const key of ["started_at", "model_context_window", "collaboration_mode_kind"]) {
		if (params.taskStarted[key] !== undefined) {
			envContext[key] = params.taskStarted[key];
		}
	}

	if (params.dynamicTools.length > 0) {
		toolContext.dynamic_tools = params.dynamicTools;
		toolContext.tool_count = params.dynamicTools.length;
	}
	const baseInstructions = summarizeBaseInstructions(params.sessionMeta.base_instructions);
	if (Object.keys(baseInstructions).length > 0) {
		externalContext.base_instructions = baseInstructions;
	}
	const sessionMetaSnapshot = pickKeys(params.sessionMeta, [
		"id",
		"timestamp",
		"cwd",
		"originator",
		"cli_version",
		"source",
		"model_provider",
	]);
	if (Object.keys(sessionMetaSnapshot).length > 0) {
		externalContext.session_meta = sessionMetaSnapshot;
	}
	if (Object.keys(params.turnContext).length > 0) {
		envContext.turn_context_raw = params.turnContext;
	}

	if (params.goals.length > 0) {
		externalContext.goals = params.goals;
		externalContext.goal_count = params.goals.length;
		externalContext.goal_statuses = Array.from(new Set(params.goals.map((goal) => goal.status).filter(Boolean)));
	}
	if (params.spawnEdges.length > 0) {
		externalContext.spawn_edges = params.spawnEdges;
		externalContext.spawn_edge_count = params.spawnEdges.length;
		externalContext.has_parent_thread = params.spawnEdges.some((edge) => Boolean(edge.parent_thread_id));
		externalContext.has_child_threads = params.spawnEdges.some((edge) => Boolean(edge.child_thread_id));
	}
	const tokenTelemetry = summarizeTokenTelemetry(params.tokenCount);
	if (Object.keys(tokenTelemetry).length > 0) {
		externalContext.token_telemetry = tokenTelemetry;
	}

	return {
		user_input: params.lastUserInput,
		recent_dialogue:
			params.dialogue.length > 0
				? params.dialogue.slice(-8)
				: params.lastUserInput
					? [`user: ${params.lastUserInput}`]
					: [],
		retrieved_memory: [],
		tool_context: toolContext,
		workspace_context: workspaceContext,
		env_context: envContext,
		external_context: externalContext,
	};
}

async function normalizeThread(pool: Pool, threadId: string): Promise<void> {
	const raw = (await pool.query<RawRow>("select * from raw_events where thread_id=$1 order by seq asc", [threadId]))
		.rows;
	if (!raw.length) return;

	const threadMeta =
		(
			await pool.query<ThreadMeta>(
				"select id, source_agent, title, user_goal, cwd, git_branch, git_sha from threads where id=$1",
				[threadId],
			)
		).rows[0] ?? null;

	await pool.query("delete from steps where thread_id=$1", [threadId]);
	await pool.query("delete from memories where thread_id=$1 and memory_inferred=true", [threadId]);
	await pool.query("delete from tool_calls where thread_id=$1", [threadId]);
	await pool.query("delete from memory_accesses where thread_id=$1", [threadId]);

	const firstUserMessage =
		raw
			.map((event) => {
				if (event.event_type !== "event_msg") return "";
				const outer = asRecord(event.payload);
				const inner = asRecord(outer.payload);
				if (inner.type !== "user_message") return "";
				return normalizeText(inner.message);
			})
			.find(Boolean) ?? null;

	const preloadedSessionMeta = raw.find((event) => event.event_type === "session_meta");
	const sessionPayload = preloadedSessionMeta ? asRecord(asRecord(preloadedSessionMeta.payload).payload) : {};
	const preloadedTurnContext = raw.find((event) => event.event_type === "turn_context");
	const initialTurnContext = preloadedTurnContext ? asRecord(asRecord(preloadedTurnContext.payload).payload) : {};
	const preloadedTaskStarted = raw.find((event) => {
		if (event.event_type !== "event_msg") return false;
		const payload = asRecord(asRecord(event.payload).payload);
		return payload.type === "task_started";
	});
	const initialTaskStarted = preloadedTaskStarted ? asRecord(asRecord(preloadedTaskStarted.payload).payload) : {};

	const dynamicToolsMap = new Map<string, DynamicToolSummary>();
	for (const tool of asArray(sessionPayload.dynamic_tools)) {
		const summary = summarizeDynamicTool(asRecord(tool));
		if (summary.name) dynamicToolsMap.set(`${summary.namespace ?? ""}:${summary.name}`, summary);
	}
	for (const event of raw) {
		if (event.event_type !== "codex_thread_dynamic_tool") continue;
		const data = asRecord(asRecord(event.payload).data);
		const summary = summarizeDynamicTool(data);
		if (summary.name) dynamicToolsMap.set(`${summary.namespace ?? ""}:${summary.name}`, summary);
	}

	const goals: GoalSummary[] = raw
		.filter((event) => event.event_type === "codex_thread_goal")
		.map((event) => {
			const data = asRecord(asRecord(event.payload).data);
			return {
				goal_id: data.goal_id == null ? null : String(data.goal_id),
				objective: data.objective == null ? null : String(data.objective),
				status: data.status == null ? null : String(data.status),
				token_budget: typeof data.token_budget === "number" ? data.token_budget : null,
				tokens_used: typeof data.tokens_used === "number" ? data.tokens_used : null,
				time_used_seconds: typeof data.time_used_seconds === "number" ? data.time_used_seconds : null,
			};
		});

	const spawnEdges: SpawnEdgeSummary[] = raw
		.filter((event) => event.event_type === "codex_thread_spawn_edge")
		.map((event) => {
			const data = asRecord(asRecord(event.payload).data);
			return {
				parent_thread_id: data.parent_thread_id == null ? null : String(data.parent_thread_id),
				child_thread_id: data.child_thread_id == null ? null : String(data.child_thread_id),
				status: data.status == null ? null : String(data.status),
			};
		});

	const dialogue: string[] = [];
	let stepIndex = 1;
	let lastUserInput = threadMeta?.user_goal ?? firstUserMessage ?? threadMeta?.title ?? null;
	const verificationByCommand = new Map<string, Record<string, unknown>>();
	let latestSessionMeta = sessionPayload;
	let latestTurnContext: Record<string, unknown> = initialTurnContext;
	let latestTaskStarted: Record<string, unknown> = initialTaskStarted;
	let latestTokenCount: Record<string, unknown> = {};
	const pendingToolCalls = new Map<string, string>();

	const pushDialogue = (role: "user" | "assistant", text: string): void => {
		const normalized = normalizeText(text);
		if (!normalized) return;
		const line = `${role}: ${normalized}`;
		if (dialogue[dialogue.length - 1] !== line) {
			dialogue.push(line);
		}
	};

	const insertStep = async (
		actionType: string,
		actionName: string,
		actionArgs: unknown,
		result: unknown,
		verification: unknown,
		createdAt: string,
		thinkingSummary: string | null = null,
	): Promise<string> => {
		const stepId = makeId();
		const observation = buildObservation({
			lastUserInput,
			dialogue,
			threadMeta,
			sessionMeta: latestSessionMeta,
			turnContext: latestTurnContext,
			taskStarted: latestTaskStarted,
			tokenCount: latestTokenCount,
			dynamicTools: Array.from(dynamicToolsMap.values()),
			goals,
			spawnEdges,
		});

		await pool.query(
			`insert into steps (
        id, thread_id, step_index, observation, thinking_raw, thinking_summary,
        action_type, action_name, action_args, result, verification, status, created_at
      ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
			[
				stepId,
				threadId,
				stepIndex++,
				observation,
				null,
				thinkingSummary,
				actionType,
				actionName,
				actionArgs ?? {},
				result ?? {},
				verification ?? {},
				"observed",
				createdAt ?? nowIso(),
			],
		);
		return stepId;
	};

	const finishToolCallFromExecution = async (
		callId: string | null,
		createdAt: string,
		exitCode: number | null,
		isError: boolean,
		resultSummary: string,
	): Promise<void> => {
		if (!callId || !pendingToolCalls.has(callId)) return;
		await updateToolCallFinish(pool, {
			id: pendingToolCalls.get(callId)!,
			finishedAt: createdAt,
			exitCode,
			isError,
			resultSummary: resultSummary.slice(0, 1200),
		});
		pendingToolCalls.delete(callId);
	};

	for (const event of raw) {
		const outerPayload = asRecord(event.payload);
		const payload = asRecord(outerPayload.payload);

		if (event.event_type === "session_meta") {
			latestSessionMeta = payload;
			continue;
		}

		if (event.event_type === "turn_context") {
			latestTurnContext = payload;
			continue;
		}

		if (event.event_type === "event_msg") {
			const t = payload.type;
			if (t === "task_started") {
				latestTaskStarted = payload;
				continue;
			}
			if (t === "token_count") {
				latestTokenCount = payload;
				continue;
			}
			if (t === "user_message") {
				const text = normalizeText(payload.message);
				if (text) {
					lastUserInput = text;
					pushDialogue("user", text);
				}
			}
			if (t === "agent_message") {
				const text = normalizeText(payload.message);
				if (text) pushDialogue("assistant", text);
				continue;
			}
			if (t === "exec_command_end") {
				await insertStep(
					"tool_result",
					"exec_command_end",
					pickKeys(payload, ["call_id", "process_id", "turn_id", "command", "cwd", "parsed_cmd", "source"]),
					pickKeys(payload, [
						"stdout",
						"stderr",
						"aggregated_output",
						"exit_code",
						"duration",
						"formatted_output",
						"status",
					]),
					{},
					event.created_at ?? nowIso(),
				);
				await finishToolCallFromExecution(
					payload.call_id == null ? null : String(payload.call_id),
					event.created_at ?? nowIso(),
					typeof payload.exit_code === "number" ? payload.exit_code : null,
					typeof payload.exit_code === "number" ? payload.exit_code !== 0 : false,
					String(payload.aggregated_output ?? payload.stdout ?? payload.stderr ?? ""),
				);
				continue;
			}
			if (t === "patch_apply_end" || t === "web_search_end") {
				await insertStep(
					"tool_result",
					String(t),
					pickKeys(payload, ["call_id", "turn_id", "query", "action"]),
					pickKeys(payload, ["stdout", "stderr", "success", "changes", "status"]),
					{},
					event.created_at ?? nowIso(),
				);
				await finishToolCallFromExecution(
					payload.call_id == null ? null : String(payload.call_id),
					event.created_at ?? nowIso(),
					typeof payload.success === "boolean" ? (payload.success ? 0 : 1) : null,
					typeof payload.success === "boolean" ? !payload.success : false,
					JSON.stringify(pickKeys(payload, ["stdout", "stderr", "changes", "action", "query"])),
				);
				continue;
			}
			if (
				t === "error" ||
				t === "turn_aborted" ||
				t === "task_complete" ||
				t === "item_completed" ||
				t === "context_compacted"
			) {
				await insertStep("event", String(t), {}, payload, {}, event.created_at ?? nowIso());
			}
			continue;
		}

		if (event.event_type === "response_item") {
			const pt = payload.type;
			if (pt === "message") {
				const text = extractResponseMessageText(payload);
				if (text) pushDialogue("assistant", text);
				await insertStep(
					"event",
					"message",
					{},
					{
						text,
						role: payload.role ?? null,
						phase: payload.phase ?? null,
						content_items: extractResponseMessageContent(payload),
					},
					{},
					event.created_at ?? nowIso(),
				);
				continue;
			}
			if (pt === "function_call") {
				const toolName = String(payload.name ?? "unknown_tool");
				const parsedArguments = parseFunctionArguments(payload.arguments);
				const toolArgs = {
					call_id: payload.call_id ?? null,
					name: toolName,
					raw_arguments: payload.arguments ?? null,
					parsed_arguments: parsedArguments,
				};
				const stepId = await insertStep("tool_call", toolName, toolArgs, {}, {}, event.created_at ?? nowIso());
				const callId = payload.call_id == null ? null : String(payload.call_id);
				const toolCallId = makeId();
				await insertToolCall(pool, {
					id: toolCallId,
					threadId,
					stepId,
					toolName,
					args: toolArgs,
					startedAt: event.created_at ?? nowIso(),
				});
				if (callId) pendingToolCalls.set(callId, toolCallId);
				continue;
			}
			if (pt === "function_call_output") {
				const outputText = payload.output == null ? "" : String(payload.output);
				await insertStep(
					"event",
					"function_call_output",
					{ call_id: payload.call_id ?? null },
					{
						call_id: payload.call_id ?? null,
						output: outputText,
						output_preview: outputText.slice(0, 1200),
					},
					{},
					event.created_at ?? nowIso(),
				);
				const callId = payload.call_id == null ? null : String(payload.call_id);
				if (callId && pendingToolCalls.has(callId)) {
					const exitCode = outputText.includes("Process exited with code 0")
						? 0
						: outputText.includes("Process exited with code")
							? 1
							: null;
					await finishToolCallFromExecution(
						callId,
						event.created_at ?? nowIso(),
						exitCode,
						outputText.includes("Process exited with code") && !outputText.includes("Process exited with code 0"),
						outputText,
					);
				}
				continue;
			}
			if (pt === "reasoning") {
				await insertStep(
					"event",
					"reasoning",
					{},
					{
						summary: asArray(payload.summary),
						content_present: payload.content != null,
						encrypted_content_present: typeof payload.encrypted_content === "string",
					},
					{},
					event.created_at ?? nowIso(),
					"protected_or_unavailable",
				);
				continue;
			}
			if (pt === "custom_tool_call" || pt === "web_search_call") {
				await insertStep(
					"event",
					String(pt),
					pickKeys(payload, ["call_id", "name", "status", "action", "input"]),
					{},
					{},
					event.created_at ?? nowIso(),
				);
				continue;
			}
			if (pt === "custom_tool_call_output") {
				await insertStep(
					"event",
					"custom_tool_call_output",
					{ call_id: payload.call_id ?? null },
					{
						call_id: payload.call_id ?? null,
						output: payload.output ?? null,
					},
					{},
					event.created_at ?? nowIso(),
				);
				continue;
			}
		}

		if (event.event_type === "run_start") {
			lastUserInput = normalizeText(payload.userGoal) || lastUserInput;
			continue;
		}
		if (event.event_type === "verification_start") {
			const command = String(payload.command ?? "");
			verificationByCommand.set(command, {
				command,
				startedAt: payload.startedAt ?? event.created_at,
			});
			continue;
		}
		if (event.event_type === "verification_stdout" || event.event_type === "verification_stderr") {
			const command = String(payload.command ?? "");
			const current = verificationByCommand.get(command) ?? { command };
			const key = event.event_type === "verification_stdout" ? "stdout" : "stderr";
			const previous = String(current[key] ?? "");
			current[key] = previous + String(payload.chunk ?? "");
			verificationByCommand.set(command, current);
			continue;
		}
		if (event.event_type === "verification_end") {
			const command = String(payload.command ?? "");
			const current = verificationByCommand.get(command) ?? { command };
			current.exitCode = payload.exitCode ?? null;
			current.endedAt = payload.endedAt ?? event.created_at;
			verificationByCommand.set(command, current);
			await insertStep("verification", command, {}, {}, current, event.created_at ?? nowIso());
			continue;
		}
		if (
			event.event_type === "stdout" ||
			event.event_type === "stderr" ||
			event.event_type === "run_end" ||
			event.event_type === "git_diff_snapshot"
		) {
			await insertStep("wrapped_event", event.event_type, {}, outerPayload, {}, event.created_at ?? nowIso());
		}
	}

	const summarySource =
		dialogue.length > 0
			? dialogue.slice(-8).join("\n")
			: latestSessionMeta.cwd
				? `workspace: ${latestSessionMeta.cwd}\nuser_goal: ${lastUserInput ?? ""}`
				: (lastUserInput ?? "");
	const summary = summarySource.slice(0, 2000);
	if (summary) {
		const memoryId = makeId();
		await pool.query(
			`insert into memories (
        id, thread_id, memory_type, scope, content_raw, content_summary,
        source_step_id, memory_observed, memory_inferred, created_at
      ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
			[memoryId, threadId, "thread_summary", "thread", summary, summary.slice(0, 512), null, false, true, nowIso()],
		);
		await insertMemoryAccess(pool, {
			id: makeId(),
			threadId,
			memoryId,
			accessType: "write",
			reason: "inferred_thread_summary_from_dialogue",
			usedInContext: false,
			createdAt: nowIso(),
		});
	}
}
