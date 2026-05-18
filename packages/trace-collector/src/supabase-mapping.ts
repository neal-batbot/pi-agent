import { createHash } from "node:crypto";

export type JsonRecord = Record<string, unknown>;

export interface ParsedCodexLine {
	timestamp: string;
	type: string;
	payload: JsonRecord;
	rawLine: JsonRecord;
}

export interface SupabaseSessionRow {
	id: string;
	sourceAgent: string;
	captureMode: "imported" | "wrapped" | "observed";
	title: string | null;
	userGoal: string | null;
	cwd: string | null;
	source: string | null;
	threadSource: string | null;
	originator: string | null;
	cliVersion: string | null;
	modelProvider: string | null;
	model: string | null;
	reasoningEffort: string | null;
	personality: string | null;
	gitSha: string | null;
	gitBranch: string | null;
	gitOriginUrl: string | null;
	firstUserMessage: string | null;
	preview: string | null;
	status: string;
	rawStorageBucket: string | null;
	rawStoragePath: string | null;
	rawSha256: string | null;
	rawByteSize: number | null;
	tokensUsed: number;
	eventCount: number;
	startedAt: string;
	updatedAt: string;
	completedAt: string | null;
	rawMeta: JsonRecord;
}

export interface SupabaseEventRow {
	sessionId: string;
	turnId: string | null;
	seq: number;
	timestamp: string;
	eventType: string;
	payloadType: string | null;
	role: string | null;
	phase: string | null;
	callId: string | null;
	toolNamespace: string | null;
	toolName: string | null;
	status: string | null;
	contentText: string | null;
	arguments: unknown;
	outputText: string | null;
	tokenUsage: unknown;
	durationMs: number | null;
	error: unknown;
	rawPayload: JsonRecord;
	rawLine: JsonRecord;
}

export interface SupabaseTurnRow {
	id: string;
	sessionId: string;
	turnId: string;
	seq: number;
	startedAt: string;
	completedAt: string | null;
	cwd: string | null;
	model: string | null;
	effort: string | null;
	status: string;
	rawContext: JsonRecord;
}

export interface SupabaseMessageRow {
	sessionId: string;
	turnId: string | null;
	seq: number;
	role: string;
	phase: string | null;
	content: string;
	metadata: JsonRecord;
}

export interface SupabaseToolCallRow {
	sessionId: string;
	turnId: string | null;
	callId: string;
	toolType: string;
	namespace: string | null;
	name: string;
	arguments: unknown;
	output: string | null;
	exitCode: number | null;
	stdout: string | null;
	stderr: string | null;
	durationMs: number | null;
	status: string | null;
	error: unknown;
	startedAt: string | null;
	completedAt: string | null;
}

export interface MappedCodexEvent {
	event: SupabaseEventRow;
	messages: SupabaseMessageRow[];
	toolCall: SupabaseToolCallRow | null;
}

export function asRecord(value: unknown): JsonRecord {
	return value && typeof value === "object" && !Array.isArray(value) ? (value as JsonRecord) : {};
}

function asArray(value: unknown): unknown[] {
	return Array.isArray(value) ? value : [];
}

function asString(value: unknown): string | null {
	return typeof value === "string" && value.length > 0 ? value : null;
}

function asNumber(value: unknown): number | null {
	return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function normalizeCodexTimestamp(value: unknown, fallback = new Date()): string {
	if (typeof value === "string") {
		const parsed = new Date(value);
		if (!Number.isNaN(parsed.valueOf())) return parsed.toISOString();
	}
	if (typeof value === "number" && Number.isFinite(value)) {
		const millis = value > 10_000_000_000 ? value : value * 1000;
		const parsed = new Date(millis);
		if (!Number.isNaN(parsed.valueOf())) return parsed.toISOString();
	}
	return fallback.toISOString();
}

export function safeParseJsonLine(line: string): ParsedCodexLine | null {
	try {
		const parsed = JSON.parse(line) as JsonRecord;
		const payload = asRecord(parsed.payload);
		return {
			timestamp: normalizeCodexTimestamp(parsed.timestamp),
			type: asString(parsed.type) ?? "unknown",
			payload,
			rawLine: parsed,
		};
	} catch {
		return null;
	}
}

function parseJsonArgument(value: unknown): unknown {
	if (typeof value !== "string") return value ?? {};
	try {
		return JSON.parse(value) as unknown;
	} catch {
		return value;
	}
}

function normalizeText(value: unknown): string | null {
	if (typeof value !== "string") return null;
	const normalized = value.replace(/\s+/g, " ").trim();
	return normalized.length > 0 ? normalized : null;
}

function contentTextFromParts(content: unknown): string | null {
	const parts = asArray(content)
		.map((item) => {
			const record = asRecord(item);
			return asString(record.text) ?? "";
		})
		.filter(Boolean);
	return normalizeText(parts.join("\n"));
}

function messageTextFromPayload(payload: JsonRecord): string | null {
	if (payload.type === "message") return contentTextFromParts(payload.content);
	if (typeof payload.message === "string") return normalizeText(payload.message);
	if (typeof payload.text === "string") return normalizeText(payload.text);
	return null;
}

function splitToolName(name: string | null): { namespace: string | null; name: string } {
	if (!name) return { namespace: null, name: "unknown" };
	const parts = name.split(".");
	if (parts.length <= 1) return { namespace: null, name };
	return { namespace: parts.slice(0, -1).join("."), name: parts[parts.length - 1] ?? name };
}

function tokenUsageFromPayload(payload: JsonRecord): unknown {
	if (payload.type !== "token_count") return null;
	return {
		info: payload.info ?? null,
		rate_limits: payload.rate_limits ?? null,
	};
}

function roleFromPayload(eventType: string, payload: JsonRecord): string | null {
	const explicitRole = asString(payload.role);
	if (explicitRole) return explicitRole === "assistant" ? "assistant" : explicitRole;
	if (eventType !== "event_msg") return null;
	if (payload.type === "user_message") return "user";
	if (payload.type === "agent_message") return "assistant";
	return null;
}

function payloadType(eventType: string, payload: JsonRecord): string | null {
	return asString(payload.type) ?? eventType;
}

function extractError(payload: JsonRecord): unknown {
	if (payload.error !== undefined) return payload.error;
	if (payload.is_error === true) return { is_error: true };
	return null;
}

function outputTextFromPayload(payload: JsonRecord): string | null {
	if (typeof payload.output === "string") return payload.output;
	if (typeof payload.result === "string") return payload.result;
	return null;
}

function makeToolCall(payload: JsonRecord, timestamp: string, turnId: string | null): SupabaseToolCallRow | null {
	const type = asString(payload.type);
	const callId = asString(payload.call_id);
	if (!callId) return null;

	if (type === "function_call") {
		const tool = splitToolName(asString(payload.name));
		return {
			sessionId: "",
			turnId,
			callId,
			toolType: "function",
			namespace: tool.namespace,
			name: tool.name,
			arguments: parseJsonArgument(payload.arguments),
			output: null,
			exitCode: null,
			stdout: null,
			stderr: null,
			durationMs: null,
			status: "started",
			error: null,
			startedAt: timestamp,
			completedAt: null,
		};
	}

	if (type === "function_call_output") {
		return {
			sessionId: "",
			turnId,
			callId,
			toolType: "function",
			namespace: null,
			name: "unknown",
			arguments: {},
			output: outputTextFromPayload(payload),
			exitCode: asNumber(payload.exit_code),
			stdout: asString(payload.stdout),
			stderr: asString(payload.stderr),
			durationMs: asNumber(payload.duration_ms),
			status: payload.is_error === true ? "error" : "completed",
			error: extractError(payload),
			startedAt: null,
			completedAt: timestamp,
		};
	}

	return null;
}

export function mapCodexLineToSupabaseEvent(
	line: ParsedCodexLine,
	sessionId: string,
	seq: number,
	currentTurnId: string | null,
): MappedCodexEvent {
	const payload = line.payload;
	const payloadKind = payloadType(line.type, payload);
	const role = roleFromPayload(line.type, payload);
	const phase = asString(payload.phase);
	const contentText = messageTextFromPayload(payload);
	const callId = asString(payload.call_id);
	const toolName = splitToolName(asString(payload.name));
	const toolCall = makeToolCall(payload, line.timestamp, currentTurnId);
	if (toolCall) toolCall.sessionId = sessionId;

	const event: SupabaseEventRow = {
		sessionId,
		turnId: currentTurnId,
		seq,
		timestamp: line.timestamp,
		eventType: line.type,
		payloadType: payloadKind,
		role,
		phase,
		callId,
		toolNamespace: toolName.namespace,
		toolName: payload.type === "function_call" ? toolName.name : null,
		status: asString(payload.status),
		contentText,
		arguments: payload.type === "function_call" ? parseJsonArgument(payload.arguments) : null,
		outputText: outputTextFromPayload(payload),
		tokenUsage: tokenUsageFromPayload(payload),
		durationMs: asNumber(payload.duration_ms),
		error: extractError(payload),
		rawPayload: payload,
		rawLine: line.rawLine,
	};

	const messages: SupabaseMessageRow[] =
		role && contentText
			? [
					{
						sessionId,
						turnId: currentTurnId,
						seq,
						role,
						phase,
						content: contentText,
						metadata: {
							event_type: line.type,
							payload_type: payloadKind,
						},
					},
				]
			: [];

	return { event, messages, toolCall };
}

export function buildSupabaseSessionRow(params: {
	sessionId: string;
	lines: ParsedCodexLine[];
	eventCount: number;
	sourcePath?: string | null;
	rawJsonl?: string | null;
}): SupabaseSessionRow {
	const metaLine = params.lines.find((line) => line.type === "session_meta");
	const meta = asRecord(metaLine?.payload);
	const git = asRecord(meta.git);
	const firstUserMessage =
		params.lines
			.map((line) => {
				const role = roleFromPayload(line.type, line.payload);
				return role === "user" ? messageTextFromPayload(line.payload) : null;
			})
			.find((text): text is string => Boolean(text)) ?? null;
	const firstTimestamp = params.lines[0]?.timestamp ?? new Date().toISOString();
	const lastTimestamp = params.lines[params.lines.length - 1]?.timestamp ?? firstTimestamp;
	const tokenEvents = params.lines
		.map((line) => asRecord(asRecord(line.payload.info).total_token_usage))
		.filter((usage) => typeof usage.total_tokens === "number");
	const latestTokenUsage = tokenEvents[tokenEvents.length - 1];
	const turnContext = asRecord(params.lines.find((line) => line.type === "turn_context")?.payload);

	return {
		id: params.sessionId,
		sourceAgent: "codex",
		captureMode: "imported",
		title: firstUserMessage,
		userGoal: firstUserMessage,
		cwd: asString(meta.cwd) ?? asString(turnContext.cwd),
		source: asString(meta.source),
		threadSource: asString(meta.thread_source),
		originator: asString(meta.originator),
		cliVersion: asString(meta.cli_version),
		modelProvider: asString(meta.model_provider),
		model: asString(turnContext.model),
		reasoningEffort: asString(turnContext.effort),
		personality: asString(turnContext.personality),
		gitSha: asString(git.commit_hash) ?? asString(git.sha) ?? asString(meta.git_sha),
		gitBranch: asString(git.branch) ?? asString(meta.git_branch),
		gitOriginUrl: asString(git.repository_url) ?? asString(git.origin_url) ?? asString(meta.git_origin_url),
		firstUserMessage,
		preview: firstUserMessage,
		status: "imported",
		rawStorageBucket: null,
		rawStoragePath: null,
		rawSha256: params.rawJsonl ? createHash("sha256").update(params.rawJsonl).digest("hex") : null,
		rawByteSize: params.rawJsonl ? Buffer.byteLength(params.rawJsonl) : null,
		tokensUsed:
			latestTokenUsage && typeof latestTokenUsage.total_tokens === "number" ? latestTokenUsage.total_tokens : 0,
		eventCount: params.eventCount,
		startedAt: asString(meta.timestamp) ?? firstTimestamp,
		updatedAt: lastTimestamp,
		completedAt: lastTimestamp,
		rawMeta: {
			session_meta: meta,
			source_path: params.sourcePath ?? null,
		},
	};
}

export function buildSupabaseTurnRows(sessionId: string, lines: ParsedCodexLine[]): SupabaseTurnRow[] {
	const turns: SupabaseTurnRow[] = [];
	let seq = 1;

	for (const line of lines) {
		if (line.type !== "turn_context") continue;
		const turnId = turnIdFromContextPayload(line.payload);
		if (!turnId) continue;
		if (turns.some((turn) => turn.turnId === turnId)) continue;

		turns.push({
			id: `${sessionId}:${turnId}`,
			sessionId,
			turnId,
			seq: seq++,
			startedAt: line.timestamp,
			completedAt: null,
			cwd: asString(line.payload.cwd),
			model: asString(line.payload.model),
			effort: asString(line.payload.effort),
			status: "observed",
			rawContext: line.payload,
		});
	}

	const latestTimestampByTurn = new Map<string, string>();
	let currentTurnId: string | null = null;
	for (const line of lines) {
		if (line.type === "turn_context") currentTurnId = turnIdFromContextPayload(line.payload) ?? currentTurnId;
		if (currentTurnId) latestTimestampByTurn.set(currentTurnId, line.timestamp);
	}

	return turns.map((turn) => ({
		...turn,
		completedAt: latestTimestampByTurn.get(turn.turnId) ?? null,
		status: "imported",
	}));
}

export function turnIdFromContextPayload(payload: JsonRecord): string | null {
	return asString(payload.turn_id);
}
