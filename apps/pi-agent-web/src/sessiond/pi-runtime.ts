import {
	type AgentSessionEvent,
	AuthStorage,
	createAgentSession,
	DefaultResourceLoader,
	getAgentDir,
	ModelRegistry,
	SessionManager,
	SettingsManager,
} from "@earendil-works/pi-coding-agent";
import type { ModelSelection } from "../shared/types.js";
import { createArtifactsToolDefinition } from "./artifacts-tool.js";
import type { AgentRuntime, AgentRuntimeFactory } from "./types.js";

function createModelRegistry(): ModelRegistry {
	return ModelRegistry.create(AuthStorage.create());
}

function resolveRequiredModel(registry: ModelRegistry, selection: ModelSelection) {
	const model = registry.find(selection.provider, selection.id);
	if (!model) {
		throw new Error(`Model not found: ${selection.provider}/${selection.id}`);
	}
	return model;
}

function resolveOptionalModel(registry: ModelRegistry, selection: ModelSelection | undefined) {
	return selection ? resolveRequiredModel(registry, selection) : undefined;
}

export function createWebRuntimeAppendSystemPrompt(): string {
	return [
		"Pi Agent Web runs as a browser control plane with real workspace tools.",
		"When the user asks you to create, update, or save a file or artifact, call the appropriate tool in that same turn.",
		"Use write/edit for workspace files. Use artifacts for browser-previewable drafts, documents, diagrams, or standalone HTML artifacts.",
		"If the user confirms a previously proposed file or artifact creation, perform the tool call immediately.",
		"Do not reply with only future-tense text such as 'I will create it now' when a tool can complete the requested action.",
		"Ask a clarification question only when the target file/artifact or requested output is genuinely ambiguous.",
	].join("\n");
}

export const createPiAgentRuntime: AgentRuntimeFactory = async ({
	session,
	workspace,
	modelSelection,
	emit,
}): Promise<AgentRuntime> => {
	const modelRegistry = createModelRegistry();
	const sessionManager = SessionManager.open(session.path, undefined, workspace.path);
	const agentDir = getAgentDir();
	const settingsManager = SettingsManager.create(workspace.path, agentDir);
	const resourceLoader = new DefaultResourceLoader({
		cwd: workspace.path,
		agentDir,
		settingsManager,
		appendSystemPromptOverride: (base) => [...base, createWebRuntimeAppendSystemPrompt()],
	});
	await resourceLoader.reload();
	const { session: agentSession } = await createAgentSession({
		cwd: workspace.path,
		sessionManager,
		settingsManager,
		resourceLoader,
		modelRegistry,
		model: resolveOptionalModel(modelRegistry, modelSelection),
		customTools: [createArtifactsToolDefinition(sessionManager.buildSessionContext().messages)],
		sessionStartEvent: { type: "session_start", reason: "startup" },
	});
	const unsubscribe = agentSession.subscribe((event: AgentSessionEvent) => {
		emit({
			type: "agent_event",
			sessionId: session.id,
			event,
			status: agentSession.isStreaming ? "streaming" : "idle",
		});
	});

	return {
		prompt: async (text) => {
			await agentSession.prompt(text, {
				source: "rpc",
				streamingBehavior: agentSession.isStreaming ? "followUp" : undefined,
			});
		},
		setModel: async (selection) => {
			const model = resolveRequiredModel(modelRegistry, selection);
			await agentSession.setModel(model);
		},
		abort: async () => {
			agentSession.abort();
		},
		stop: async () => {
			unsubscribe();
			agentSession.abort();
		},
		reload: async () => {
			await agentSession.reload();
		},
	};
};
