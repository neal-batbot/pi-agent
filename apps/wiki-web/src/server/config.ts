import path from "node:path";

export interface PlatformConfig {
	readonly host: string;
	readonly port: number;
	/** Directory holding the SQLite database and the Published Wiki repository. */
	readonly dataDir: string;
	readonly databaseFile: string;
	readonly wikiRepositoryPath: string;
	/** Root of the immutable Raw Sources workspace. */
	readonly corpusRoot: string;
	readonly retrieval: {
		readonly host: string;
		readonly port: number;
		readonly token: string;
		/** When false the supervisor assumes the service is already running. */
		readonly spawn: boolean;
		readonly pythonBin: string;
	};
	/** Phase 1 single-user token. Phase 2 replaces this with real sessions. */
	readonly accessToken: string;
	readonly knowledgeSpaceId: string;
	readonly userId: string;
}

export class ConfigError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "ConfigError";
	}
}

function required(env: NodeJS.ProcessEnv, key: string, hint: string): string {
	const value = env[key];
	if (!value) {
		throw new ConfigError(`${key} is not set. ${hint}`);
	}
	return value;
}

/**
 * Configuration is read once at boot and fails loudly.
 *
 * Nothing here has a silent default that could produce a running-but-wrong
 * platform: no corpus root means no evidence, and no retrieval token means an
 * unauthenticated retrieval service. Both are better as a refusal to start.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): PlatformConfig {
	const dataDir = path.resolve(env.WIKI_DATA_DIR ?? path.join(process.cwd(), ".wiki-data"));
	return {
		host: env.WIKI_HOST ?? "127.0.0.1",
		port: Number.parseInt(env.WIKI_PORT ?? "8604", 10),
		dataDir,
		databaseFile: env.WIKI_DATABASE_FILE ?? path.join(dataDir, "platform.sqlite"),
		wikiRepositoryPath: env.WIKI_REPO_PATH ?? path.join(dataDir, "wiki"),
		corpusRoot: required(env, "MCU_CORPUS_ROOT", "Point it at the Raw Sources workspace."),
		retrieval: {
			host: env.WIKI_RETRIEVAL_HOST ?? "127.0.0.1",
			port: Number.parseInt(env.WIKI_RETRIEVAL_PORT ?? "8611", 10),
			token: required(env, "WIKI_RETRIEVAL_TOKEN", "Generate one with `openssl rand -hex 16`."),
			spawn: env.WIKI_RETRIEVAL_SPAWN !== "false",
			pythonBin: env.WIKI_PYTHON_BIN ?? "python3",
		},
		accessToken: required(env, "WIKI_ACCESS_TOKEN", "This is the Phase 1 single-user login token."),
		knowledgeSpaceId: env.WIKI_SPACE_ID ?? "0199a000-0000-7000-8000-000000000001",
		userId: env.WIKI_USER_ID ?? "0199a000-0000-7000-8000-000000000002",
	};
}

export function retrievalBaseUrl(config: PlatformConfig): string {
	return `http://${config.retrieval.host}:${config.retrieval.port}`;
}
