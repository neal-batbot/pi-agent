import { mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { migrate, SqliteDriver } from "@wiki-platform/db";
import { PACK_ID, PACK_VERSION, seedWikiRepository } from "@wiki-platform/pack-mcu-dsp";
import { GitWikiStore, WikiIndex } from "@wiki-platform/pages";
import { computeCorpusRevision } from "@wiki-platform/vfs";
import { createModelGateway, modelGatewayFromEnv } from "@wiki-platform/worker";
import { AgentHost } from "./agent-host.js";
import { authenticate } from "./auth.js";
import { loadConfig, type PlatformConfig } from "./config.js";
import { createRequestContext, notFound, sendError } from "./http.js";
import { logEvent } from "./log.js";
import { createDefaultRateLimits } from "./rate-limit.js";
import { allRoutes, type RouteDeps } from "./routes.js";
import { reconcileInterruptedRuns } from "./run-reconciler.js";
import { RunEventBus } from "./sse.js";
import { serveStatic } from "./static-assets.js";
import { PlatformStore } from "./store.js";

export async function bootstrap(config: PlatformConfig = loadConfig()) {
	mkdirSync(config.dataDir, { recursive: true });

	const database = new SqliteDriver({ location: config.databaseFile });
	await migrate(database);
	await ensureSpaceAndUser(database, config);

	const corpusRevision = await computeCorpusRevision(config.corpusRoot);

	// Seeding is idempotent and refuses to touch an existing repository, so a
	// restart never rewrites publication history.
	const seed = seedWikiRepository(config.wikiRepositoryPath);
	const wikiStore = new GitWikiStore({ repositoryPath: seed.repositoryPath });
	const wikiIndex = new WikiIndex();
	await wikiIndex.rebuildFrom(wikiStore);

	const store = new PlatformStore(database, config.knowledgeSpaceId);

	// Before accepting connections: close out runs a previous process left
	// mid-flight, so no SSE client waits forever on a run_end that will never come.
	const reconciled = await reconcileInterruptedRuns(store);
	if (reconciled > 0) {
		logEvent("runs_reconciled", { count: reconciled });
	}

	const bus = new RunEventBus();
	const gateway = createModelGateway(modelGatewayFromEnv());

	const host = new AgentHost({
		store,
		bus,
		gateway,
		corpusRoot: config.corpusRoot,
		corpusRevision,
		wikiStore,
		wikiIndex,
		knowledgeSpaceId: config.knowledgeSpaceId,
		reviewMode: config.reviewMode,
		packId: PACK_ID,
		packVersion: PACK_VERSION,
	});

	const deps: RouteDeps = {
		store,
		host,
		bus,
		wikiStore,
		wikiIndex,
		corpusRevision,
		corpusRoot: config.corpusRoot,
		knowledgeSpaceId: config.knowledgeSpaceId,
		models: gateway.models,
		authMode: config.auth.mode,
		limits: createDefaultRateLimits(),
	};
	const routes = allRoutes(deps);

	// In Barbot mode, users are upserted on their first authenticated request.
	// An in-memory Set avoids a DB round-trip on every subsequent request.
	const seenUsers = new Set<string>();

	const server = createServer((request, response) => {
		const context = createRequestContext(request, response, `http://${config.host}:${config.port}`);

		void (async () => {
			try {
				if (context.segments[0] !== "api") {
					await serveStatic(context);
					return;
				}
				// This assigns either the local single-user identity or a verified
				// Barbot identity before routing.
				authenticate(context, config.auth);
				if (config.auth.mode === "barbot" && context.userId && !seenUsers.has(context.userId)) {
					await store.ensureUser(context.userId);
					seenUsers.add(context.userId);
				}
				for (const route of routes) {
					if (await route(context)) {
						return;
					}
				}
				notFound(response);
			} catch (error) {
				if (!response.headersSent) {
					sendError(response, error);
				} else {
					response.end();
				}
			}
		})();
	});

	server.listen(config.port, config.host, () => {
		process.stdout.write(
			`wiki-platform listening on http://${config.host}:${config.port}\n` +
				`  corpus revision: ${corpusRevision}\n` +
				`  domain pack:     ${PACK_ID}@${PACK_VERSION}\n` +
				`  wiki:            ${seed.repositoryPath} (${seed.pages} pages, ${seed.created ? "seeded" : "existing"})\n` +
				(reconciled > 0 ? `  reconciled:      ${reconciled} interrupted run(s) from a previous process\n` : ""),
		);
	});

	const shutdown = () => {
		server.close();
		void database.close();
	};
	process.once("SIGINT", shutdown);
	process.once("SIGTERM", shutdown);

	return { server, deps, shutdown };
}

/**
 * Seeds the organization and Knowledge Space on first boot.
 *
 * In anonymous mode, a single local owner is created so foreign keys hold from
 * the first request. In Barbot mode users are Barbot
 * identities: they are upserted per-request on first sight, so no pre-seeded user
 * is needed here.
 */
async function ensureSpaceAndUser(database: SqliteDriver, config: PlatformConfig): Promise<void> {
	const at = new Date().toISOString();
	const organizationId = "0199a000-0000-7000-8000-000000000000";
	await database.transaction(async (tx) => {
		if (!(await tx.queryOne("SELECT id FROM organizations WHERE id = $1", [organizationId]))) {
			await tx.execute("INSERT INTO organizations (id, name, created_at) VALUES ($1, $2, $3)", [
				organizationId,
				"Default organization",
				at,
			]);
		}
		if (!(await tx.queryOne("SELECT id FROM knowledge_spaces WHERE id = $1", [config.knowledgeSpaceId]))) {
			await tx.execute(
				"INSERT INTO knowledge_spaces (id, organization_id, name, description, created_at) VALUES ($1, $2, $3, $4, $5)",
				[config.knowledgeSpaceId, organizationId, "NOVOSENSE MCU / DSP", "First Knowledge Space", at],
			);
		}
		if (config.auth.mode === "anonymous") {
			const { userId } = config.auth;
			if (!(await tx.queryOne("SELECT id FROM users WHERE id = $1", [userId]))) {
				await tx.execute(
					"INSERT INTO users (id, email, display_name, status, created_at) VALUES ($1, $2, $3, 'active', $4)",
					[userId, "owner@localhost", "Owner", at],
				);
			}
			if (
				!(await tx.queryOne("SELECT id FROM memberships WHERE knowledge_space_id = $1 AND user_id = $2", [
					config.knowledgeSpaceId,
					userId,
				]))
			) {
				await tx.execute(
					"INSERT INTO memberships (id, knowledge_space_id, user_id, role, created_at) VALUES ($1, $2, $3, 'owner', $4)",
					["0199a000-0000-7000-8000-000000000003", config.knowledgeSpaceId, userId, at],
				);
			}
		}
	});
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop() ?? "")) {
	bootstrap().catch((error) => {
		process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
		process.exit(1);
	});
}
