import path from "node:path";

/**
 * How the platform authenticates incoming requests.
 *
 * "anonymous" — local single-user mode with no browser credential.
 * "barbot" — offline HS256 JWT issued by the Barbot platform;
 *             `userId` comes from the JWT's `sub` claim, no round-trip required.
 */
export type AuthConfig =
	| { readonly mode: "anonymous"; readonly userId: string }
	| { readonly mode: "barbot"; readonly jwtSecret: string };

export interface PlatformConfig {
	readonly host: string;
	readonly port: number;
	/** Directory holding the SQLite database and the Published Wiki repository. */
	readonly dataDir: string;
	readonly databaseFile: string;
	readonly wikiRepositoryPath: string;
	/** Root of the immutable Raw Sources workspace. */
	readonly corpusRoot: string;
	readonly auth: AuthConfig;
	readonly knowledgeSpaceId: string;
	/**
	 * Whether the Agent's Wiki edits require human review before publication.
	 * "required" is the default: an unreviewed page in the Published Wiki is a
	 * governance decision someone should have made on purpose (WIKI_REVIEW_MODE=direct).
	 */
	readonly reviewMode: "direct" | "required";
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
 * Nothing here has a silent corpus default that could produce a
 * running-but-wrong platform.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): PlatformConfig {
	const dataDir = path.resolve(env.WIKI_DATA_DIR ?? path.join(process.cwd(), ".wiki-data"));
	const authMode = env.WIKI_AUTH_MODE === "barbot" ? "barbot" : "anonymous";
	const auth: AuthConfig =
		authMode === "barbot"
			? {
					mode: "barbot",
					jwtSecret: required(env, "WIKI_JWT_SECRET", "Shared HS256 secret with the Barbot platform."),
				}
			: {
					mode: "anonymous",
					userId: env.WIKI_USER_ID ?? "0199a000-0000-7000-8000-000000000002",
				};
	return {
		host: env.WIKI_HOST ?? "127.0.0.1",
		port: Number.parseInt(env.WIKI_PORT ?? "8604", 10),
		dataDir,
		databaseFile: env.WIKI_DATABASE_FILE ?? path.join(dataDir, "platform.sqlite"),
		wikiRepositoryPath: env.WIKI_REPO_PATH ?? path.join(dataDir, "wiki"),
		corpusRoot: required(env, "MCU_CORPUS_ROOT", "Point it at the Raw Sources workspace."),
		auth,
		knowledgeSpaceId: env.WIKI_SPACE_ID ?? "0199a000-0000-7000-8000-000000000001",
		reviewMode: env.WIKI_REVIEW_MODE === "direct" ? "direct" : "required",
	};
}
