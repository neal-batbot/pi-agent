import { access, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { DefaultPackageManager, SettingsManager } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import { PackageCatalogCache } from "../src/server/package-catalog-cache.js";
import {
	cancelPackageJob,
	enqueuePackageActionJob,
	PackageJobAbortRegistry,
	runPackageJob,
} from "../src/server/package-job-runner.js";
import { PackageJobStore } from "../src/server/package-jobs.js";
import {
	classifyPackageRisk,
	explainPackageRisk,
	installPackageWithManager,
	listInstalledPackagesFromManager,
	listInstalledPackagesFromSettings,
	listInstalledPackagesWithSettings,
	parseCatalogHtml,
	parseCatalogStats,
	removePackageWithManager,
	resolveRuntimeResourcesWithManager,
	updatePackageWithManager,
} from "../src/server/package-market.js";
import {
	decodePackageActionWorkerInput,
	encodePackageActionWorkerInput,
	type PackageActionProcessInput,
	PackageProcessCancelledError,
	runAbortableChildProcess,
} from "../src/server/package-process-runner.js";
import { handlePackageRoutes } from "../src/server/routes/packages.js";
import type { ProjectLookup } from "../src/server/routes/projects.js";
import { WorkbenchEventStore } from "../src/server/workbench-event-store.js";
import type { SessionDaemon } from "../src/sessiond/session-daemon.js";

describe("package market", () => {
	it("parses package catalog cards from pi.dev package HTML", () => {
		const packages = parseCatalogHtml(`
			<h3><a href="/packages/pi-subagents">pi-subagents</a></h3>
			<p>Pi extension for delegating tasks to subagents</p>
			<p>nicopreme 99.8K/mo 4d ago</p>
			<p>extension skill prompt</p>
			<a href="https://www.npmjs.com/package/pi-subagents">npm</a>
			<a href="https://github.com/nicopreme/pi-subagents">repo</a>
			<a href="/packages/pi-subagents/report">report</a>
			<code>$ pi install npm:pi-subagents </code>
	`);

		expect(packages).toEqual([
			expect.objectContaining({
				name: "pi-subagents",
				description: "Pi extension for delegating tasks to subagents",
				types: ["extension", "skill", "prompt"],
				downloads: "99.8K/mo",
				publishedAt: "4d ago",
				installCommand: "pi install npm:pi-subagents",
				npmUrl: "https://www.npmjs.com/package/pi-subagents",
				repoUrl: "https://github.com/nicopreme/pi-subagents",
				reportUrl: "/packages/pi-subagents/report",
				risk: "privileged",
				riskReason: "Extensions run code inside the Pi runtime and can access runtime capabilities.",
			}),
		]);
	});

	it("keeps package type words in catalog descriptions", () => {
		const packages = parseCatalogHtml(`
			<h3>pi-author-kit</h3>
			<p>A package for extension authors with reusable prompt templates</p>
			<p>acme 1,234/mo 10mo ago</p>
			<p>package skill prompt</p>
			<a href="https://www.npmjs.com/package/pi-author-kit">npm</a>
			<a href="https://github.com/acme/pi-author-kit">repo</a>
			<a href="/packages/pi-author-kit/report">report</a>
			<code>$ pi install npm:pi-author-kit </code>
		`);

		expect(packages).toEqual([
			expect.objectContaining({
				name: "pi-author-kit",
				description: "A package for extension authors with reusable prompt templates",
				types: ["skill", "prompt", "package"],
				downloads: "1,234/mo",
				publishedAt: "10mo ago",
				reportUrl: "/packages/pi-author-kit/report",
				risk: "caution",
			}),
		]);
	});

	it("parses current pi.dev package cards from data attributes", () => {
		const packages = parseCatalogHtml(`
			<article class="surface-panel content-card" data-package-card="true" data-package-name="context-mode" data-package-types="" data-package-downloads="117857" data-package-date="1779642958113">
				<div class="packages-card-body">
					<h3 class="packages-name"><a href="/packages/context-mode">context-mode</a></h3>
					<p class="packages-desc">MCP plugin that saves 98% of your context window. Works with Codex CLI.</p>
					<div class="packages-meta"><span>mksglu</span><span>117.9K/mo</span><span>6d ago</span></div>
					<div class="packages-badges"><span class="meta-chip packages-badge" data-type="package">package</span></div>
					<div class="packages-links">
						<a href="https://www.npmjs.com/package/context-mode">npm</a>
						<a href="https://github.com/mksglu/context-mode">repo</a>
						<a href="/packages/context-mode/report">report</a>
					</div>
				</div>
			</article>
		`);

		expect(packages).toEqual([
			expect.objectContaining({
				name: "context-mode",
				description: "MCP plugin that saves 98% of your context window. Works with Codex CLI.",
				types: ["package"],
				downloads: "117.9K/mo",
				publishedAt: "6d ago",
				installCommand: "pi install npm:context-mode",
				npmUrl: "https://www.npmjs.com/package/context-mode",
				repoUrl: "https://github.com/mksglu/context-mode",
				reportUrl: "/packages/context-mode/report",
				risk: "low",
			}),
		]);
	});

	it("parses pi.dev catalog range metadata", () => {
		expect(parseCatalogStats("<main><p>1-50 / 3,379</p></main>")).toEqual({
			pageStart: 1,
			pageEnd: 50,
			totalCount: 3379,
		});
		expect(parseCatalogStats("<main>No range here</main>")).toEqual({});
	});

	it("classifies package risk with an explainable reason", () => {
		expect(classifyPackageRisk(["extension"])).toBe("privileged");
		expect(classifyPackageRisk(["skill"])).toBe("caution");
		expect(classifyPackageRisk(["prompt"])).toBe("caution");
		expect(classifyPackageRisk(["theme"])).toBe("caution");
		expect(classifyPackageRisk(["package"])).toBe("low");
		expect(explainPackageRisk(["skill"])).toBe(
			"Skills, prompts, and themes are lower-risk package resources, but their content still affects agent behavior.",
		);
	});

	it("caches package catalog fetches until the TTL expires", async () => {
		let now = 1_000;
		let calls = 0;
		const cache = new PackageCatalogCache({
			ttlMs: 500,
			now: () => now,
			fetchCatalog: async (query) => {
				calls += 1;
				return [
					{
						name: `package-${query.query ?? "all"}-${calls}`,
						description: "",
						types: ["package"],
						installCommand: "pi install npm:package",
						risk: "low",
						riskReason: "No privileged extension resources were detected.",
					},
				];
			},
		});

		await expect(cache.get({ query: "demo" })).resolves.toMatchObject([{ name: "package-demo-1" }]);
		await expect(cache.getWithMetadata({ query: "demo" })).resolves.toMatchObject({
			packages: [{ name: "package-demo-1" }],
			catalog: { source: "memory-cache", cached: true, stale: false },
		});
		await expect(cache.get({ query: "demo" })).resolves.toMatchObject([{ name: "package-demo-1" }]);
		expect(calls).toBe(1);

		now = 1_501;
		await expect(cache.get({ query: "demo" })).resolves.toMatchObject([{ name: "package-demo-2" }]);
		expect(calls).toBe(2);
	});

	it("persists package catalog results and falls back to disk when pi.dev fetch fails", async () => {
		let calls = 0;
		const dir = await mkdtemp(join(tmpdir(), "pi-agent-web-package-catalog-cache-"));
		const file = join(dir, "package-catalog-cache.json");
		const cache = new PackageCatalogCache({
			filePath: file,
			fetchCatalog: async () => {
				calls += 1;
				return {
					packages: [
						{
							name: "pi-subagents",
							description: "Delegate tasks to subagents",
							types: ["extension"],
							installCommand: "pi install npm:pi-subagents",
							risk: "privileged",
							riskReason: "Extensions run code inside the Pi runtime and can access runtime capabilities.",
						},
					],
					stats: { pageStart: 1, pageEnd: 50, totalCount: 3379 },
				};
			},
		});

		await expect(cache.get({ query: "subagents" })).resolves.toMatchObject([{ name: "pi-subagents" }]);
		await expect(cache.getWithMetadata({ query: "subagents" })).resolves.toMatchObject({
			catalog: { source: "memory-cache", cached: true, stale: false },
		});
		expect(calls).toBe(1);

		const restored = new PackageCatalogCache({
			filePath: file,
			fetchCatalog: async () => {
				throw new Error("pi.dev unavailable");
			},
		});

		await expect(restored.getWithMetadata({ query: "subagents" })).resolves.toMatchObject({
			packages: [{ name: "pi-subagents" }],
			catalog: { source: "disk-cache", cached: true, stale: true, pageStart: 1, pageEnd: 50, totalCount: 3379 },
		});
	});

	it("tracks package jobs in memory", async () => {
		let now = 1_000;
		const store = new PackageJobStore(() => new Date(now).toISOString());

		const job = await store.create({ action: "install", source: "npm:pi-subagents", scope: "project" });
		expect(job).toMatchObject({
			action: "install",
			source: "npm:pi-subagents",
			scope: "project",
			status: "queued",
			events: [],
			createdAt: new Date(1_000).toISOString(),
			updatedAt: new Date(1_000).toISOString(),
		});

		now = 2_000;
		await store.start(job.id);
		await store.appendEvent(job.id, "package:install:npm:pi-subagents");
		await store.complete(job.id, ["package:resolved:npm:pi-subagents"]);

		await expect(store.get(job.id)).resolves.toMatchObject({
			status: "completed",
			events: ["package:install:npm:pi-subagents", "package:resolved:npm:pi-subagents"],
			updatedAt: new Date(2_000).toISOString(),
		});
	});

	it("restores package jobs from disk", async () => {
		let now = 1_000;
		const dir = await mkdtemp(join(tmpdir(), "pi-agent-web-package-jobs-"));
		const file = join(dir, "package-jobs.json");
		const store = new PackageJobStore(() => new Date(now).toISOString(), file);

		const job = await store.create({ action: "update", source: "npm:pi-subagents", scope: "project" });
		now = 2_000;
		await store.start(job.id);
		await store.complete(job.id, ["package:update:npm:pi-subagents"]);

		const restored = new PackageJobStore(() => new Date(3_000).toISOString(), file);
		await expect(restored.get(job.id)).resolves.toMatchObject({
			id: job.id,
			action: "update",
			status: "completed",
			events: ["package:update:npm:pi-subagents"],
		});
	});

	it("marks queued or running package jobs as interrupted after restart", async () => {
		let now = 1_000;
		const dir = await mkdtemp(join(tmpdir(), "pi-agent-web-package-jobs-interrupted-"));
		const file = join(dir, "package-jobs.json");
		const store = new PackageJobStore(() => new Date(now).toISOString(), file);

		const queuedJob = await store.create({ action: "install", source: "npm:queued", scope: "project" });
		const runningJob = await store.create({ action: "update", source: "npm:running", scope: "project" });
		await store.start(runningJob.id);

		now = 5_000;
		const restored = new PackageJobStore(() => new Date(now).toISOString(), file);
		await expect(restored.get(queuedJob.id)).resolves.toMatchObject({
			status: "failed",
			error: "Package job was interrupted by server restart",
			updatedAt: new Date(5_000).toISOString(),
		});
		await expect(restored.get(runningJob.id)).resolves.toMatchObject({
			status: "failed",
			error: "Package job was interrupted by server restart",
			events: expect.arrayContaining(["error:Package job was interrupted by server restart"]),
		});
	});

	it("marks stale queued or running package jobs as timed out", async () => {
		let now = 1_000;
		const store = new PackageJobStore(() => new Date(now).toISOString(), undefined, { staleTimeoutMs: 500 });
		const queuedJob = await store.create({ action: "install", source: "npm:queued", scope: "project" });
		const runningJob = await store.create({ action: "update", source: "npm:running", scope: "project" });
		await store.start(runningJob.id);

		now = 2_000;

		await expect(store.get(queuedJob.id)).resolves.toMatchObject({
			status: "failed",
			error: "Package job timed out",
			events: expect.arrayContaining(["error:Package job timed out"]),
		});
		await expect(store.get(runningJob.id)).resolves.toMatchObject({
			status: "failed",
			error: "Package job timed out",
		});
	});

	it("does not let late package job completion overwrite a terminal failure", async () => {
		let now = 1_000;
		const store = new PackageJobStore(() => new Date(now).toISOString(), undefined, { staleTimeoutMs: 500 });
		const job = await store.create({ action: "install", source: "npm:late", scope: "project" });
		await store.start(job.id);

		now = 2_000;
		await store.get(job.id);
		await store.complete(job.id, ["package:install:npm:late"]);

		await expect(store.get(job.id)).resolves.toMatchObject({
			status: "failed",
			error: "Package job timed out",
			events: ["error:Package job timed out"],
		});
	});

	it("cancels queued or running package jobs and ignores late results", async () => {
		let now = 1_000;
		const store = new PackageJobStore(() => new Date(now).toISOString());
		const queuedJob = await store.create({ action: "install", source: "npm:queued", scope: "project" });
		const runningJob = await store.create({ action: "update", source: "npm:running", scope: "project" });
		await store.start(runningJob.id);

		now = 2_000;
		await expect(store.cancel(queuedJob.id)).resolves.toMatchObject({
			status: "cancelled",
			events: ["cancelled:Package job cancelled"],
			updatedAt: new Date(2_000).toISOString(),
		});
		await expect(store.cancel(runningJob.id)).resolves.toMatchObject({
			status: "cancelled",
			events: ["cancelled:Package job cancelled"],
		});

		await store.complete(runningJob.id, ["package:update:npm:running"]);
		await store.fail(queuedJob.id, "late failure");

		await expect(store.get(runningJob.id)).resolves.toMatchObject({
			status: "cancelled",
			events: ["cancelled:Package job cancelled"],
		});
		await expect(store.get(queuedJob.id)).resolves.toMatchObject({
			status: "cancelled",
			events: ["cancelled:Package job cancelled"],
		});
	});

	it("encodes package action worker input for process-isolated package jobs", () => {
		const input = {
			action: "install" as const,
			source: "npm:pi-subagents",
			scope: "project" as const,
			workspacePath: "/workspace",
		};

		expect(decodePackageActionWorkerInput(encodePackageActionWorkerInput(input))).toEqual(input);
	});

	it("kills abortable package action child processes on cancellation", async () => {
		const dir = await mkdtemp(join(tmpdir(), "pi-agent-web-package-process-cancel-"));
		const marker = join(dir, "completed.txt");
		const controller = new AbortController();
		const run = runAbortableChildProcess({
			command: process.execPath,
			args: ["-e", "setTimeout(() => require('node:fs').writeFileSync(process.argv[1], 'done'), 200)", marker],
			signal: controller.signal,
			killGraceMs: 25,
		});

		setTimeout(() => controller.abort(), 10);
		await expect(run).rejects.toBeInstanceOf(PackageProcessCancelledError);
		await new Promise((resolve) => setTimeout(resolve, 250));
		await expect(
			access(marker).then(
				() => true,
				() => false,
			),
		).resolves.toBe(false);
	});

	it("does not start package manager work for a job cancelled before the runner starts", async () => {
		const dir = await mkdtemp(join(tmpdir(), "pi-agent-web-package-job-cancel-before-start-"));
		const store = new PackageJobStore();
		const events = new WorkbenchEventStore(join(dir, "events.jsonl"));
		const job = await store.create({ action: "install", source: "npm:cancelled", scope: "project" });
		const calls: string[] = [];

		await store.cancel(job.id);
		await runPackageJob(store, events, job, "workspace-1", async () => {
			calls.push("install");
			return { action: "install", source: job.source, scope: job.scope, events: ["package:install:npm:cancelled"] };
		});

		expect(calls).toEqual([]);
		await expect(store.get(job.id)).resolves.toMatchObject({
			status: "cancelled",
			events: ["cancelled:Package job cancelled"],
		});
		await expect(events.list({ workspaceId: "workspace-1" })).resolves.toEqual([]);
	});

	it("enqueues package action jobs and runs them with workspace context", async () => {
		const dir = await mkdtemp(join(tmpdir(), "pi-agent-web-package-job-enqueue-"));
		const store = new PackageJobStore();
		const events = new WorkbenchEventStore(join(dir, "events.jsonl"));
		const calls: PackageActionProcessInput[] = [];

		const job = await enqueuePackageActionJob({
			action: "update",
			source: "npm:pi-subagents",
			scope: "project",
			workspaceId: "workspace-1",
			workspacePath: dir,
			packageJobStore: store,
			workbenchEventStore: events,
			packageActionRunner: async (input) => {
				calls.push(input);
				return {
					action: input.action,
					source: input.source,
					scope: input.scope,
					events: [`package:${input.action}:${input.source}`],
				};
			},
		});

		await waitForJob(store, job.id, "completed");
		expect(calls).toEqual([{ action: "update", source: "npm:pi-subagents", scope: "project", workspacePath: dir }]);
		await expect(events.list({ workspaceId: "workspace-1" })).resolves.toEqual([
			expect.objectContaining({
				type: "package",
				title: "update npm:pi-subagents",
				detail: "workspace:workspace-1 | package:update:npm:pi-subagents",
			}),
		]);
	});

	it("releases active package job runners when a running job is cancelled", async () => {
		const dir = await mkdtemp(join(tmpdir(), "pi-agent-web-package-job-active-cancel-"));
		const store = new PackageJobStore();
		const events = new WorkbenchEventStore(join(dir, "events.jsonl"));
		const registry = new PackageJobAbortRegistry();
		const job = await store.create({
			action: "install",
			source: "npm:active",
			scope: "project",
			workspaceId: "workspace-1",
		});
		let receivedSignal: AbortSignal | undefined;
		let operationResolved = false;

		const runner = runPackageJob(
			store,
			events,
			job,
			"workspace-1",
			async (signal) => {
				receivedSignal = signal;
				await new Promise(() => undefined);
				operationResolved = true;
				return { action: "install", source: job.source, scope: job.scope, events: ["package:install:npm:active"] };
			},
			registry,
		);

		await waitForJob(store, job.id, "running");
		const cancelled = await cancelPackageJob(store, events, job.id, registry);
		await runner;

		expect(cancelled).toMatchObject({ status: "cancelled" });
		expect(receivedSignal?.aborted).toBe(true);
		expect(operationResolved).toBe(false);
		await expect(store.get(job.id)).resolves.toMatchObject({
			status: "cancelled",
			events: ["cancelled:Package job cancelled"],
		});
		await expect(events.list({ workspaceId: "workspace-1" })).resolves.toEqual([
			expect.objectContaining({
				type: "package",
				title: "cancel npm:active",
				detail: expect.stringContaining(`package:cancel:${job.id}`),
			}),
		]);
	});

	it("lists package jobs newest first", async () => {
		let now = 1_000;
		const store = new PackageJobStore(() => new Date(now).toISOString());
		await store.create({ action: "install", source: "npm:first", scope: "project" });
		now = 2_000;
		await store.create({ action: "update", source: "npm:second", scope: "project" });

		await expect(store.list()).resolves.toMatchObject([
			{ source: "npm:second", status: "queued" },
			{ source: "npm:first", status: "queued" },
		]);
	});

	it("routes package installation through a job and exposes it by id", async () => {
		const packageDir = await mkdtemp(join(tmpdir(), "pi-agent-web-route-package-"));
		const jobStore = new PackageJobStore();
		const workbenchEventStore = new WorkbenchEventStore(join(packageDir, "events.jsonl"));
		const project = {
			id: "project-1",
			name: "Project",
			path: packageDir,
			createdAt: new Date(0).toISOString(),
			updatedAt: new Date(0).toISOString(),
		};
		const workspace = {
			id: "workspace-1",
			projectId: project.id,
			name: "Workspace",
			path: packageDir,
			isGit: false,
			isWorktree: false,
		};
		const lookup: ProjectLookup = {
			listAllWorkspaces: async () => [workspace],
			findProject: async () => project,
			findWorkspace: async () => workspace,
		};
		const dependencies = {
			daemon: {} as unknown as SessionDaemon,
			lookup,
			workbenchEventStore,
			catalogCache: new PackageCatalogCache({ fetchCatalog: async () => [] }),
			packageJobStore: jobStore,
			packageActionRunner: async (input: PackageActionProcessInput) => ({
				action: input.action,
				source: input.source,
				scope: input.scope,
				events: [`package:${input.action}:${input.source ?? "all"}`],
			}),
		};
		const installResponse = createJsonResponse();
		const handled = await handlePackageRoutes(
			createApiContext("POST", "/api/packages/install", installResponse.response, {
				source: packageDir,
				scope: "project",
				workspaceId: "workspace-1",
				trustAccepted: true,
			}),
			dependencies,
		);

		expect(handled).toBe(true);
		const created = installResponse.readBody();
		expect(installResponse.status()).toBe(202);
		expect(created).toMatchObject({
			job: { action: "install", source: packageDir, scope: "project", status: "queued" },
		});
		const jobId = readJobId(created);
		await waitForJob(jobStore, jobId, "completed");

		const getResponse = createJsonResponse();
		await expect(
			handlePackageRoutes(
				createApiContext("GET", `/api/packages/jobs/${jobId}`, getResponse.response),
				dependencies,
			),
		).resolves.toBe(true);
		expect(getResponse.readBody()).toMatchObject({
			job: { id: jobId, action: "install", source: packageDir, scope: "project", status: "completed" },
		});
		await waitForWorkbenchEvents(workbenchEventStore, workspace.id, 1);

		const listResponse = createJsonResponse();
		await expect(
			handlePackageRoutes(createApiContext("GET", "/api/packages/jobs", listResponse.response), dependencies),
		).resolves.toBe(true);
		expect(listResponse.readBody()).toMatchObject({
			jobs: [expect.objectContaining({ id: jobId, status: "completed" })],
		});
	});

	it("routes package job cancellation through the package API", async () => {
		const packageDir = await mkdtemp(join(tmpdir(), "pi-agent-web-route-package-cancel-"));
		const jobStore = new PackageJobStore();
		const workbenchEventStore = new WorkbenchEventStore(join(packageDir, "events.jsonl"));
		const job = await jobStore.create({
			action: "install",
			source: "npm:pi-subagents",
			scope: "project",
			workspaceId: "workspace-1",
		});
		await jobStore.start(job.id);
		const dependencies = {
			daemon: {} as unknown as SessionDaemon,
			lookup: {
				listAllWorkspaces: async () => [],
				findProject: async () => undefined,
				findWorkspace: async () => undefined,
			} satisfies ProjectLookup,
			workbenchEventStore,
			catalogCache: new PackageCatalogCache({ fetchCatalog: async () => [] }),
			packageJobStore: jobStore,
		};
		const response = createJsonResponse();

		await expect(
			handlePackageRoutes(
				createApiContext("POST", `/api/packages/jobs/${job.id}/cancel`, response.response),
				dependencies,
			),
		).resolves.toBe(true);

		expect(response.status()).toBe(200);
		expect(response.readBody()).toMatchObject({
			job: {
				id: job.id,
				status: "cancelled",
				events: ["cancelled:Package job cancelled"],
			},
		});
		await expect(workbenchEventStore.list({ workspaceId: "workspace-1" })).resolves.toEqual([
			expect.objectContaining({
				type: "package",
				title: "cancel npm:pi-subagents",
				detail: expect.stringContaining(`package:cancel:${job.id}`),
			}),
		]);
	});

	it("keeps package job cancellation audit idempotent", async () => {
		const packageDir = await mkdtemp(join(tmpdir(), "pi-agent-web-route-package-cancel-idempotent-"));
		const jobStore = new PackageJobStore();
		const workbenchEventStore = new WorkbenchEventStore(join(packageDir, "events.jsonl"));
		const job = await jobStore.create({
			action: "install",
			source: "npm:pi-subagents",
			scope: "project",
			workspaceId: "workspace-1",
		});
		await jobStore.start(job.id);
		const dependencies = {
			daemon: {} as unknown as SessionDaemon,
			lookup: {
				listAllWorkspaces: async () => [],
				findProject: async () => undefined,
				findWorkspace: async () => undefined,
			} satisfies ProjectLookup,
			workbenchEventStore,
			catalogCache: new PackageCatalogCache({ fetchCatalog: async () => [] }),
			packageJobStore: jobStore,
		};

		for (let attempt = 0; attempt < 2; attempt += 1) {
			const response = createJsonResponse();
			await expect(
				handlePackageRoutes(
					createApiContext("POST", `/api/packages/jobs/${job.id}/cancel`, response.response),
					dependencies,
				),
			).resolves.toBe(true);
			expect(response.status()).toBe(200);
		}

		await expect(workbenchEventStore.list({ workspaceId: "workspace-1" })).resolves.toEqual([
			expect.objectContaining({
				type: "package",
				title: "cancel npm:pi-subagents",
			}),
		]);
	});

	it("serves package details by catalog name", async () => {
		const packageDir = await mkdtemp(join(tmpdir(), "pi-agent-web-route-package-detail-"));
		const dependencies = {
			daemon: {} as unknown as SessionDaemon,
			lookup: {
				listAllWorkspaces: async () => [],
				findProject: async () => undefined,
				findWorkspace: async () => undefined,
			} satisfies ProjectLookup,
			workbenchEventStore: new WorkbenchEventStore(join(packageDir, "events.jsonl")),
			catalogCache: new PackageCatalogCache({
				fetchCatalog: async () => [
					{
						name: "pi-subagents",
						description: "Delegate tasks to subagents",
						types: ["extension"],
						installCommand: "pi install npm:pi-subagents",
						risk: "privileged",
						riskReason: "Extensions run code inside the Pi runtime and can access runtime capabilities.",
					},
				],
			}),
			packageJobStore: new PackageJobStore(),
		};
		const response = createJsonResponse();

		await expect(
			handlePackageRoutes(createApiContext("GET", "/api/packages/pi-subagents", response.response), dependencies),
		).resolves.toBe(true);

		expect(response.status()).toBe(200);
		expect(response.readBody()).toMatchObject({
			package: {
				name: "pi-subagents",
				installCommand: "pi install npm:pi-subagents",
				risk: "privileged",
			},
		});
	});

	it("serves installed packages without falling through to package detail routing", async () => {
		const packageDir = await mkdtemp(join(tmpdir(), "pi-agent-web-route-package-installed-"));
		const workspace = {
			id: "workspace-1",
			projectId: "project-1",
			name: "Workspace",
			path: packageDir,
			isGit: false,
			isWorktree: false,
		};
		const dependencies = {
			daemon: {} as unknown as SessionDaemon,
			lookup: {
				listAllWorkspaces: async () => [workspace],
				findProject: async () => undefined,
				findWorkspace: async (workspaceId: string) => (workspaceId === workspace.id ? workspace : undefined),
			} satisfies ProjectLookup,
			workbenchEventStore: new WorkbenchEventStore(join(packageDir, "events.jsonl")),
			catalogCache: new PackageCatalogCache({ fetchCatalog: async () => [] }),
			packageJobStore: new PackageJobStore(),
		};
		const response = createJsonResponse();

		await expect(
			handlePackageRoutes(
				createApiContext("GET", "/api/packages/installed?scope=project&workspaceId=workspace-1", response.response),
				dependencies,
			),
		).resolves.toBe(true);

		expect(response.status()).toBe(200);
		expect(response.readBody()).toMatchObject({ packages: [] });
	});

	it("returns 404 for unknown package details", async () => {
		const packageDir = await mkdtemp(join(tmpdir(), "pi-agent-web-route-package-detail-missing-"));
		const dependencies = {
			daemon: {} as unknown as SessionDaemon,
			lookup: {
				listAllWorkspaces: async () => [],
				findProject: async () => undefined,
				findWorkspace: async () => undefined,
			} satisfies ProjectLookup,
			workbenchEventStore: new WorkbenchEventStore(join(packageDir, "events.jsonl")),
			catalogCache: new PackageCatalogCache({ fetchCatalog: async () => [] }),
			packageJobStore: new PackageJobStore(),
		};
		const response = createJsonResponse();

		await expect(
			handlePackageRoutes(createApiContext("GET", "/api/packages/not-found", response.response), dependencies),
		).resolves.toBe(true);

		expect(response.status()).toBe(404);
	});

	it("requires explicit trust confirmation before installing packages", async () => {
		const packageDir = await mkdtemp(join(tmpdir(), "pi-agent-web-route-package-trust-"));
		const workspace = {
			id: "workspace-1",
			projectId: "project-1",
			name: "Workspace",
			path: packageDir,
			isGit: false,
			isWorktree: false,
		};
		const dependencies = {
			daemon: {} as unknown as SessionDaemon,
			lookup: {
				listAllWorkspaces: async () => [workspace],
				findProject: async () => undefined,
				findWorkspace: async () => workspace,
			} satisfies ProjectLookup,
			workbenchEventStore: new WorkbenchEventStore(join(packageDir, "events.jsonl")),
			catalogCache: new PackageCatalogCache({ fetchCatalog: async () => [] }),
			packageJobStore: new PackageJobStore(),
		};
		const response = createJsonResponse();

		const handled = await handlePackageRoutes(
			createApiContext("POST", "/api/packages/install", response.response, {
				source: packageDir,
				scope: "project",
				workspaceId: "workspace-1",
			}),
			dependencies,
		);

		expect(handled).toBe(true);
		expect(response.status()).toBe(409);
		expect(response.readBody()).toMatchObject({
			error: "Package installation requires explicit trustAccepted confirmation",
			action: "install",
			source: packageDir,
			scope: "project",
		});
	});

	it("requires explicit trust confirmation before mutating package state", async () => {
		const packageDir = await mkdtemp(join(tmpdir(), "pi-agent-web-route-package-mutation-trust-"));
		await mkdir(join(packageDir, ".pi"), { recursive: true });
		await writeFile(join(packageDir, ".pi", "settings.json"), JSON.stringify({ packages: ["npm:pi-subagents"] }));
		const workspace = {
			id: "workspace-1",
			projectId: "project-1",
			name: "Workspace",
			path: packageDir,
			isGit: false,
			isWorktree: false,
		};
		const dependencies = {
			daemon: {} as unknown as SessionDaemon,
			lookup: {
				listAllWorkspaces: async () => [workspace],
				findProject: async () => undefined,
				findWorkspace: async () => workspace,
			} satisfies ProjectLookup,
			workbenchEventStore: new WorkbenchEventStore(join(packageDir, "events.jsonl")),
			catalogCache: new PackageCatalogCache({ fetchCatalog: async () => [] }),
			packageJobStore: new PackageJobStore(),
		};

		for (const [path, action] of [
			["/api/packages/remove", "remove"],
			["/api/packages/enable", "enable"],
			["/api/packages/disable", "disable"],
			["/api/packages/update", "update"],
		] as const) {
			const response = createJsonResponse();
			await expect(
				handlePackageRoutes(
					createApiContext("POST", path, response.response, {
						source: "npm:pi-subagents",
						scope: "project",
						workspaceId: "workspace-1",
					}),
					dependencies,
				),
			).resolves.toBe(true);
			expect(response.status()).toBe(409);
			expect(response.readBody()).toMatchObject({
				error: `Package ${action} requires explicit trustAccepted confirmation`,
				action,
				source: "npm:pi-subagents",
				scope: "project",
			});
		}

		await expect(dependencies.packageJobStore.list()).resolves.toEqual([]);
		await expect(dependencies.workbenchEventStore.list({ workspaceId: workspace.id })).resolves.toEqual([]);
	});

	it("rejects package mutations without a source", async () => {
		const packageDir = await mkdtemp(join(tmpdir(), "pi-agent-web-route-package-source-"));
		await mkdir(join(packageDir, ".pi"), { recursive: true });
		await writeFile(join(packageDir, ".pi", "settings.json"), JSON.stringify({ packages: [] }));
		const workspace = {
			id: "workspace-1",
			projectId: "project-1",
			name: "Workspace",
			path: packageDir,
			isGit: false,
			isWorktree: false,
		};
		const dependencies = {
			daemon: {} as unknown as SessionDaemon,
			lookup: {
				listAllWorkspaces: async () => [workspace],
				findProject: async () => undefined,
				findWorkspace: async () => workspace,
			} satisfies ProjectLookup,
			workbenchEventStore: new WorkbenchEventStore(join(packageDir, "events.jsonl")),
			catalogCache: new PackageCatalogCache({ fetchCatalog: async () => [] }),
			packageJobStore: new PackageJobStore(),
		};

		for (const path of [
			"/api/packages/install",
			"/api/packages/remove",
			"/api/packages/enable",
			"/api/packages/disable",
			"/api/packages/update",
		]) {
			const response = createJsonResponse();
			await expect(
				handlePackageRoutes(
					createApiContext("POST", path, response.response, {
						source: "   ",
						scope: "project",
						workspaceId: "workspace-1",
						trustAccepted: true,
					}),
					dependencies,
				),
			).resolves.toBe(true);
			expect(response.status()).toBe(400);
			expect(response.readBody()).toEqual({ error: "Package source is required" });
		}

		await expect(dependencies.packageJobStore.list()).resolves.toEqual([]);
		await expect(dependencies.workbenchEventStore.list({ workspaceId: workspace.id })).resolves.toEqual([]);
	});

	it("routes package enable and disable through auditable workbench events", async () => {
		const packageDir = await mkdtemp(join(tmpdir(), "pi-agent-web-route-package-toggle-"));
		await mkdir(join(packageDir, ".pi"), { recursive: true });
		await writeFile(join(packageDir, ".pi", "settings.json"), JSON.stringify({ packages: ["npm:pi-subagents"] }));
		const workspace = {
			id: "workspace-1",
			projectId: "project-1",
			name: "Workspace",
			path: packageDir,
			isGit: false,
			isWorktree: false,
		};
		const workbenchEventStore = new WorkbenchEventStore(join(packageDir, "events.jsonl"));
		const dependencies = {
			daemon: {} as unknown as SessionDaemon,
			lookup: {
				listAllWorkspaces: async () => [workspace],
				findProject: async () => undefined,
				findWorkspace: async () => workspace,
			} satisfies ProjectLookup,
			workbenchEventStore,
			catalogCache: new PackageCatalogCache({ fetchCatalog: async () => [] }),
			packageJobStore: new PackageJobStore(),
		};
		const disableResponse = createJsonResponse();

		await expect(
			handlePackageRoutes(
				createApiContext("POST", "/api/packages/disable", disableResponse.response, {
					source: "npm:pi-subagents",
					scope: "project",
					workspaceId: "workspace-1",
					trustAccepted: true,
				}),
				dependencies,
			),
		).resolves.toBe(true);

		expect(disableResponse.status()).toBe(200);
		expect(disableResponse.readBody()).toMatchObject({
			result: { action: "disable", source: "npm:pi-subagents", scope: "project" },
			packages: [expect.objectContaining({ source: "npm:pi-subagents", enabled: false })],
		});
		await expect(workbenchEventStore.list({ workspaceId: workspace.id })).resolves.toMatchObject([
			expect.objectContaining({
				type: "package",
				title: "disable npm:pi-subagents",
				detail: "workspace:workspace-1 | package:disable:npm:pi-subagents",
			}),
		]);

		const enableResponse = createJsonResponse();
		await expect(
			handlePackageRoutes(
				createApiContext("POST", "/api/packages/enable", enableResponse.response, {
					source: "npm:pi-subagents",
					scope: "project",
					workspaceId: "workspace-1",
					trustAccepted: true,
				}),
				dependencies,
			),
		).resolves.toBe(true);

		expect(enableResponse.status()).toBe(200);
		expect(enableResponse.readBody()).toMatchObject({
			result: { action: "enable", source: "npm:pi-subagents", scope: "project" },
			packages: [expect.objectContaining({ source: "npm:pi-subagents", enabled: true })],
		});
	});

	it("rejects project-scoped package mutations without a workspace", async () => {
		const packageDir = await mkdtemp(join(tmpdir(), "pi-agent-web-route-package-missing-workspace-"));
		const dependencies = {
			daemon: {} as unknown as SessionDaemon,
			lookup: {
				listAllWorkspaces: async () => [],
				findProject: async () => undefined,
				findWorkspace: async () => undefined,
			} satisfies ProjectLookup,
			workbenchEventStore: new WorkbenchEventStore(join(packageDir, "events.jsonl")),
			catalogCache: new PackageCatalogCache({ fetchCatalog: async () => [] }),
			packageJobStore: new PackageJobStore(),
		};
		const response = createJsonResponse();

		const handled = await handlePackageRoutes(
			createApiContext("POST", "/api/packages/install", response.response, {
				source: packageDir,
				scope: "project",
			}),
			dependencies,
		);

		expect(handled).toBe(true);
		expect(response.status()).toBe(400);
		expect(response.readBody()).toEqual({
			error: "Project-scoped package installs require a workspaceId",
		});
	});

	it("maps configured packages from the coding-agent package manager", () => {
		const settingsManager = SettingsManager.inMemory({ packages: ["npm:pi-subagents"] });
		settingsManager.setProjectPackages([{ source: "npm:pi-dev-workflow", skills: [] }]);
		const packageManager = new DefaultPackageManager({
			cwd: "/workspace",
			agentDir: "/agent",
			settingsManager,
		});

		expect(listInstalledPackagesFromManager(packageManager, "global")).toEqual([
			expect.objectContaining({ source: "npm:pi-subagents", scope: "global", enabled: true }),
		]);
		expect(listInstalledPackagesFromManager(packageManager, "project")).toEqual([
			expect.objectContaining({ source: "npm:pi-dev-workflow", scope: "project", enabled: true }),
		]);
	});

	it("installs and removes local packages through the coding-agent package manager", async () => {
		const packageDir = await mkdtemp(join(tmpdir(), "pi-agent-web-local-package-"));
		const settingsManager = SettingsManager.inMemory();
		const packageManager = new DefaultPackageManager({
			cwd: packageDir,
			agentDir: join(packageDir, "agent"),
			settingsManager,
		});

		const installed = await installPackageWithManager(packageManager, {
			source: packageDir,
			scope: "project",
			workspacePath: packageDir,
		});
		expect(installed).toMatchObject({ action: "install", source: packageDir, scope: "project" });
		expect(listInstalledPackagesFromManager(packageManager, "project")).toEqual([
			expect.objectContaining({ source: packageDir, scope: "project" }),
		]);

		const removed = await removePackageWithManager(packageManager, {
			source: packageDir,
			scope: "project",
			workspacePath: packageDir,
		});
		expect(removed).toMatchObject({ action: "remove", source: packageDir, removed: true });
		expect(listInstalledPackagesFromManager(packageManager, "project")).toEqual([]);
	});

	it("routes updates through the coding-agent package manager", async () => {
		const settingsManager = SettingsManager.inMemory();
		const packageManager = new DefaultPackageManager({
			cwd: "/workspace",
			agentDir: "/agent",
			settingsManager,
		});

		await expect(updatePackageWithManager(packageManager, undefined)).resolves.toMatchObject({ action: "update" });
	});

	it("resolves runtime resources through the coding-agent package manager", async () => {
		const workspaceDir = await mkdtemp(join(tmpdir(), "pi-agent-web-runtime-resources-"));
		const agentDir = join(workspaceDir, "agent");
		const packageDir = join(workspaceDir, "packages", "pi-subagents");
		const extensionDir = join(workspaceDir, ".pi", "extensions");
		const skillDir = join(workspaceDir, ".pi", "skills", "review");
		const agentsDir = join(packageDir, "agents");
		const commandsDir = join(packageDir, "commands");
		await mkdir(extensionDir, { recursive: true });
		await mkdir(skillDir, { recursive: true });
		await mkdir(agentsDir, { recursive: true });
		await mkdir(commandsDir, { recursive: true });
		await writeFile(join(extensionDir, "index.ts"), "export default {};\n");
		await writeFile(join(skillDir, "SKILL.md"), "---\nname: review\n---\nReview workflow\n");
		await writeFile(join(agentsDir, "reviewer.md"), "---\nname: reviewer\n---\nReview agent\n");
		await writeFile(join(commandsDir, "legacy-command.md"), "Legacy command\n");
		const settingsManager = SettingsManager.inMemory();
		settingsManager.setProjectExtensionPaths(["extensions"]);
		settingsManager.setProjectSkillPaths(["skills"]);
		settingsManager.setProjectPackages([packageDir]);
		const packageManager = new DefaultPackageManager({
			cwd: workspaceDir,
			agentDir,
			settingsManager,
		});

		const resources = await resolveRuntimeResourcesWithManager(packageManager);

		expect(resources.extensions).toContainEqual(
			expect.objectContaining({ enabled: true, origin: "top-level", scope: "project", source: "local" }),
		);
		expect(resources.skills).toContainEqual(
			expect.objectContaining({ enabled: true, origin: "top-level", scope: "project", source: "local" }),
		);
		expect(resources.agents).toContainEqual(
			expect.objectContaining({ path: join(agentsDir, "reviewer.md"), origin: "directory", source: packageDir }),
		);
		expect(resources.commands).toContainEqual(
			expect.objectContaining({
				path: join(commandsDir, "legacy-command.md"),
				origin: "directory",
				source: packageDir,
			}),
		);
	});

	it("lists installed packages from Pi settings", async () => {
		const dir = await mkdtemp(join(tmpdir(), "pi-agent-web-packages-"));
		const settingsFile = join(dir, "settings.json");
		await writeFile(
			settingsFile,
			JSON.stringify({
				packages: [
					"npm:pi-subagents",
					{
						source: "npm:pi-dev-workflow",
						extensions: ["extensions/*.ts"],
						skills: [],
					},
				],
			}),
		);

		const installed = await listInstalledPackagesFromSettings(settingsFile, "project");

		expect(installed).toEqual([
			expect.objectContaining({ source: "npm:pi-subagents", scope: "project", enabled: true }),
			expect.objectContaining({
				source: "npm:pi-dev-workflow",
				scope: "project",
				resources: { extensions: ["extensions/*.ts"], skills: [] },
			}),
		]);
		expect(await readFile(settingsFile, "utf8")).toContain("pi-subagents");
	});

	it("overlays enabled state from Pi settings onto installed package summaries", async () => {
		const dir = await mkdtemp(join(tmpdir(), "pi-agent-web-package-enabled-state-"));
		const settingsFile = join(dir, "settings.json");
		const disabledPackage = {
			source: "npm:pi-subagents",
			extensions: [],
			skills: [],
			prompts: [],
			themes: [],
		};
		await writeFile(settingsFile, JSON.stringify({ packages: [disabledPackage] }));
		const settingsManager = SettingsManager.inMemory({ packages: [disabledPackage] });
		const packageManager = new DefaultPackageManager({
			cwd: dir,
			agentDir: join(dir, "agent"),
			settingsManager,
		});

		const installed = await listInstalledPackagesWithSettings(packageManager, settingsFile, "global");

		expect(installed).toEqual([
			expect.objectContaining({
				source: "npm:pi-subagents",
				scope: "global",
				enabled: false,
				resources: {
					extensions: [],
					skills: [],
					prompts: [],
					themes: [],
				},
			}),
		]);
	});
});

function createApiContext(
	method: string,
	path: string,
	response: ServerResponse,
	body?: Record<string, unknown>,
): Parameters<typeof handlePackageRoutes>[0] {
	const requestBody = body === undefined ? [] : [JSON.stringify(body)];
	const request = Readable.from(requestBody) as unknown as IncomingMessage;
	const url = new URL(path, "http://localhost");
	return {
		request,
		response,
		url,
		segments: url.pathname.split("/").filter(Boolean),
		method,
	};
}

function createJsonResponse(): {
	response: ServerResponse;
	status: () => number;
	readBody: () => unknown;
} {
	let status = 0;
	let body = "";
	const response = {
		writeHead(nextStatus: number) {
			status = nextStatus;
			return response;
		},
		end(chunk?: string | Uint8Array) {
			body = chunk ? String(chunk) : "";
		},
	} as unknown as ServerResponse;
	return {
		response,
		status: () => status,
		readBody: () => JSON.parse(body) as unknown,
	};
}

function readJobId(value: unknown): string {
	if (!isRecord(value) || !isRecord(value.job) || typeof value.job.id !== "string") {
		throw new Error("Expected package job response");
	}
	return value.job.id;
}

async function waitForJob(store: PackageJobStore, jobId: string, status: string): Promise<void> {
	for (let attempt = 0; attempt < 20; attempt += 1) {
		if ((await store.get(jobId))?.status === status) return;
		await new Promise((resolve) => setTimeout(resolve, 5));
	}
	throw new Error(`Package job ${jobId} did not reach ${status}`);
}

async function waitForWorkbenchEvents(
	store: WorkbenchEventStore,
	workspaceId: string,
	expectedCount: number,
): Promise<void> {
	for (let attempt = 0; attempt < 20; attempt += 1) {
		if ((await store.list({ workspaceId })).length === expectedCount) return;
		await new Promise((resolve) => setTimeout(resolve, 5));
	}
	throw new Error(`Workbench events did not reach ${expectedCount}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}
