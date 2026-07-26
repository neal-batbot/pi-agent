import { AuthStorage, ModelRegistry } from "@earendil-works/pi-coding-agent";

/** Environment variable Pi is told to read as the provider key fallback. */
export const API_KEY_ENV_VAR = "WIKI_MODEL_API_KEY";

export interface ModelGatewayConfig {
	/** Provider name registered with Pi's ModelRegistry. */
	readonly providerName: string;
	/** Base URL of the provider, or of an internal proxy in front of it. */
	readonly baseUrl: string;
	/** Provider API flavour, e.g. "anthropic-messages" or "openai-completions". */
	readonly api: string;
	/** The default model id, used when a user has not chosen one. */
	readonly modelId: string;
	readonly modelLabel: string;
	/**
	 * Additional selectable models on the same provider. The default above is
	 * always included; ids here extend the menu the settings page offers.
	 */
	readonly extraModels?: readonly { id: string; label: string }[];
	readonly apiKey: string;
	readonly contextWindow?: number;
	readonly maxTokens?: number;
	/** $/million tokens, for usage accounting and the budget breaker. */
	readonly cost?: { input: number; output: number; cacheRead: number; cacheWrite: number };
}

export interface GatewayModel {
	readonly id: string;
	readonly label: string;
}

export interface ModelGateway {
	readonly authStorage: AuthStorage;
	readonly modelRegistry: ModelRegistry;
	readonly providerName: string;
	/** The default model id. */
	readonly modelId: string;
	/** Every model a user may select, default first. */
	readonly models: readonly GatewayModel[];
}

/**
 * The only place a model provider key exists.
 *
 * The key is set as a *runtime* key rather than written to Pi's auth storage file,
 * so it lives in this process's memory and nowhere else: not in the browser, not
 * in a sandbox, not on disk. Ordinary users get the platform's single configured
 * model — model choice is an administrator setting, and exposing it would make
 * cost control and answer quality unpredictable at the same time.
 */
export function createModelGateway(config: ModelGatewayConfig): ModelGateway {
	if (!config.apiKey) {
		throw new Error("Model Gateway requires an API key; the platform refuses to start a worker without one");
	}

	// Default first; extras deduplicated against it so a repeated id in the
	// environment cannot register the same model twice.
	const selectable: GatewayModel[] = [
		{ id: config.modelId, label: config.modelLabel },
		...(config.extraModels ?? []).filter((model) => model.id !== config.modelId),
	];

	const authStorage = AuthStorage.inMemory();
	authStorage.setRuntimeApiKey(config.providerName, config.apiKey);

	const modelRegistry = ModelRegistry.inMemory(authStorage);
	modelRegistry.registerProvider(config.providerName, {
		name: config.providerName,
		baseUrl: config.baseUrl,
		// Pi requires a provider to declare an apiKey source before it will accept
		// model definitions. It is given the *name* of an environment variable, never
		// the secret: `ModelRegistry.getApiKeyAndHeaders` consults auth storage first,
		// and the runtime key set above always wins. The declared name is a fallback
		// that keeps validation happy without putting the key in a config object.
		apiKey: API_KEY_ENV_VAR,
		api: config.api as never,
		// `input` and `cost` are not optional in practice: the provider streamer
		// reads `model.input` before it sends anything, and usage accounting
		// reads `model.cost`. Omitting them fails at request time with a
		// TypeError rather than at configuration time, so they are always set.
		models: selectable.map((model) => ({
			id: model.id,
			name: model.label,
			reasoning: false,
			input: ["text"],
			cost: config.cost ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
			contextWindow: config.contextWindow ?? 200_000,
			maxTokens: config.maxTokens ?? 8_192,
		})),
	});

	return {
		authStorage,
		modelRegistry,
		providerName: config.providerName,
		modelId: config.modelId,
		models: selectable,
	};
}

/** Reads gateway configuration from the environment, failing loudly if incomplete. */
export function modelGatewayFromEnv(env: NodeJS.ProcessEnv = process.env): ModelGatewayConfig {
	const apiKey = env[API_KEY_ENV_VAR];
	if (!apiKey) {
		throw new Error(`${API_KEY_ENV_VAR} is not set. The Model Gateway holds the only copy of the provider key.`);
	}
	return {
		providerName: env.WIKI_MODEL_PROVIDER ?? "anthropic",
		baseUrl: env.WIKI_MODEL_BASE_URL ?? "https://api.anthropic.com",
		api: env.WIKI_MODEL_API ?? "anthropic-messages",
		modelId: env.WIKI_MODEL_ID ?? "claude-sonnet-5",
		modelLabel: env.WIKI_MODEL_LABEL ?? "Platform model",
		extraModels: parseExtraModels(env.WIKI_MODEL_IDS, env.WIKI_MODEL_LABELS),
		contextWindow: env.WIKI_MODEL_CONTEXT_WINDOW ? Number.parseInt(env.WIKI_MODEL_CONTEXT_WINDOW, 10) : undefined,
		maxTokens: env.WIKI_MODEL_MAX_TOKENS ? Number.parseInt(env.WIKI_MODEL_MAX_TOKENS, 10) : undefined,
		apiKey,
	};
}

/**
 * Parses `WIKI_MODEL_IDS` (comma-separated ids) and the optional, position-
 * aligned `WIKI_MODEL_LABELS` into selectable models. An id without a label
 * is shown by its id.
 */
export function parseExtraModels(
	idsValue: string | undefined,
	labelsValue: string | undefined,
): { id: string; label: string }[] {
	if (!idsValue) {
		return [];
	}
	const labels = (labelsValue ?? "").split(",").map((label) => label.trim());
	return idsValue
		.split(",")
		.map((id) => id.trim())
		.filter(Boolean)
		.map((id, index) => ({ id, label: labels[index] || id }));
}
