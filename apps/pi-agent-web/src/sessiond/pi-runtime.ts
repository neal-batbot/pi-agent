import {
	type AgentSessionEvent,
	AuthStorage,
	createAgentSession,
	ModelRegistry,
	SessionManager,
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

export const createPiAgentRuntime: AgentRuntimeFactory = async ({
	session,
	workspace,
	modelSelection,
	emit,
}): Promise<AgentRuntime> => {
	const modelRegistry = createModelRegistry();
	const sessionManager = SessionManager.open(session.path, undefined, workspace.path);
	const { session: agentSession } = await createAgentSession({
		cwd: workspace.path,
		sessionManager,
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
