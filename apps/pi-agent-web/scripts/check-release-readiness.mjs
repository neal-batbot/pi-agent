import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const root = process.cwd();

const files = await readFiles({
	packageJson: "package.json",
	readme: "README.md",
	releaseReadiness: "docs/release-readiness.md",
	serverIndex: "src/server/index.ts",
	sessionDaemon: "src/sessiond/session-daemon.ts",
	remoteSession: "src/client/remote-session.ts",
	reducer: "src/client/remote-session-reducer.ts",
	fileRenderers: "src/client/tool-renderers/file-operation-renderers.ts",
	pluginClient: "src/client/plugin-client.ts",
	pluginClientTest: "test/plugin-client.test.ts",
	workbenchCommandClient: "src/client/workbench-command-client.ts",
	workbenchCommandClientTest: "test/workbench-command-client.test.ts",
	pluginManifest: "src/server/plugin-manifest.ts",
	pluginActionService: "src/server/plugin-action-service.ts",
	pluginPanelService: "src/server/plugin-panel-service.ts",
	pluginPanelServiceTest: "test/plugin-panel-service.test.ts",
	pluginRoutes: "src/server/routes/plugins.ts",
	packageRoutes: "src/server/routes/packages.ts",
	packageMarket: "src/server/package-market.ts",
	packageMarketPanel: "src/client/components/package-market-panel.ts",
	packageApiClient: "src/client/package-api-client.ts",
	packageCatalogCache: "src/server/package-catalog-cache.ts",
	packageJobRunner: "src/server/package-job-runner.ts",
	packageProcessRunner: "src/server/package-process-runner.ts",
	packageActionWorker: "src/server/package-action-worker.ts",
	packageJobOutcome: "src/client/package-job-outcome.ts",
	// app shell sources: app.ts plus its composed style modules, so shell CSS
	// contract clauses keep matching after the static-styles extraction.
	clientApp: [
		"src/client/app.ts",
		"src/client/styles/base.ts",
		"src/client/styles/shell-sidebar.ts",
		"src/client/styles/chat.ts",
		"src/client/styles/agent-host-overrides.ts",
		"src/client/styles/empty-state.ts",
		"src/client/styles/workbench.ts",
		"src/client/styles/modal-responsive.ts",
	],
	restartRecovery: "src/server/restart-recovery.ts",
	sessionRoutes: "src/server/routes/sessions.ts",
	sessionLifecycleActions: "src/server/session-lifecycle-actions.ts",
	sessionModelActions: "src/server/session-model-actions.ts",
	sessionRoutesTest: "test/session-routes.test.ts",
	workbenchRoutes: "src/server/routes/workbench.ts",
	workbenchRoutesTest: "test/workbench-routes.test.ts",
	sessionHistory: "src/server/session-history.ts",
	sessionHost: "src/client/components/session-host.ts",
	projectNav: "src/client/components/project-nav.ts",
	sessionActions: "src/client/session-actions.ts",
	sessionActionsTest: "test/session-actions.test.ts",
	remoteDaemonEventState: "src/client/remote-daemon-event-state.ts",
	remoteDaemonEventStateTest: "test/remote-daemon-event-state.test.ts",
	workbenchDrawer: "src/client/components/workbench-drawer.ts",
	extensionRequestDialog: "src/client/components/extension-request-dialog.ts",
	runtimeResourceActions: "src/client/runtime-resource-actions.ts",
	health: "src/server/health.ts",
	healthTest: "test/health.test.ts",
	staticAssets: "src/server/static-assets.ts",
	staticAssetsTest: "test/static-assets.test.ts",
	browserE2e: "scripts/check-browser-e2e.mjs",
});

const packageJson = JSON.parse(files.packageJson);
const checks = [
	[
		packageJson.scripts?.check?.includes("check:browser-contract") &&
			packageJson.scripts?.check?.includes("check:browser-e2e") &&
			packageJson.scripts?.check?.includes("check:release-readiness"),
		"`npm run check` must include browser contract, browser e2e, and release readiness gates",
	],
	[
		packageJson.scripts?.["check:release-readiness"] === "node scripts/check-release-readiness.mjs",
		"`check:release-readiness` script must be registered",
	],
	[
		packageJson.scripts?.["check:browser-e2e"] === "node scripts/check-browser-e2e.mjs",
		"`check:browser-e2e` script must be registered",
	],
	[files.readme.includes("/api/health"), "README must document the health check"],
	[
		files.readme.includes("Production-style serving") &&
			files.readme.includes("development hint") &&
			files.readme.includes("`npm run check` is the release gate") &&
			!files.readme.includes("npm run test"),
		"README must document production-style serving, missing-client fallback, and a single release validation gate",
	],
	[
		files.staticAssets.includes("resolveStaticAssetRequest") &&
			files.staticAssets.includes("missing-client") &&
			files.staticAssets.includes("startsWith(`${request.clientDistDir}${sep}`)") &&
			files.staticAssetsTest.includes("resolves production-style built client assets with content types") &&
			files.staticAssetsTest.includes("rejects static asset paths that escape the built client directory"),
		"production-style static serving must have tested asset resolution, missing-client fallback, and path traversal protection",
	],
	[
		files.releaseReadiness.includes("## Closed For Beta") &&
			files.releaseReadiness.includes("## Manual Release Checks") &&
			files.releaseReadiness.includes("## Remaining Blockers"),
		"release readiness document must track closed scope, manual checks, and blockers",
	],
	[
		files.releaseReadiness.includes("GET /api/health") && files.releaseReadiness.includes("npm run check"),
		"release readiness document must mention health and validation gate",
	],
	[
		files.serverIndex.includes('url.pathname === "/api/health"') &&
			files.health.includes("createHealthResponse") &&
			files.health.includes('status: "ok" | "degraded"') &&
			files.health.includes("No configured models are available for new sessions.") &&
			files.health.includes("One or more package jobs have failed."),
		"server must expose a non-sensitive health response with degraded readiness issues",
	],
	[
		files.serverIndex.includes("handlePackageRoutes") &&
			files.serverIndex.includes("handlePluginRoutes") &&
			files.serverIndex.includes("handleSessionRoutes") &&
			files.serverIndex.includes("handleWorkbenchRoutes"),
		"server entrypoint must remain thin and route through controllers",
	],
	[
		!files.serverIndex.includes("Plugin action execution is not implemented"),
		"trusted plugin actions must not regress to the old 501 stub",
	],
	[
		files.fileRenderers.includes('registerToolRenderer("write"') &&
			files.fileRenderers.includes('registerToolRenderer("edit"'),
		"app-local write/edit renderers must stay registered",
	],
	[
		files.remoteSession.includes("pendingArtifactToolEnds") && files.remoteSession.includes("replayPendingArtifactTools"),
		"remote artifact replay must remain retryable through web-ui artifact state",
	],
	[
		files.reducer.includes('visibility === "internal"') && files.sessionDaemon.includes('visibility: "internal"'),
		"internal control-plane prompts must stay hidden from visible chat",
	],
	[
		files.sessionDaemon.includes("event.event.isError !== false") &&
			files.sessionDaemon.includes('toolName === "write"') &&
			files.sessionDaemon.includes('toolName === "artifacts"'),
		"workspace-action guard must only accept successful write/edit/artifacts completions",
	],
	[
		files.pluginRoutes.includes("trustAccepted") &&
			files.pluginActionService.includes("createPluginActionErrorWorkbenchEvent"),
		"plugin actions must require trust and audit failures",
	],
	[
		files.packageRoutes.includes("trustAccepted") &&
			files.packageRoutes.includes("rejectMissingPackageTrust") &&
			files.packageJobRunner.includes("PackageJobAbortRegistry") &&
			files.packageRoutes.includes("runPackageActionInProcess") &&
			files.packageRoutes.includes('segments[4] === "cancel"'),
		"package routes must require trust and expose process-isolated cancellation",
	],
	[
		files.packageProcessRunner.includes("runAbortableChildProcess") &&
			files.packageProcessRunner.includes("PackageProcessCancelledError") &&
			files.packageActionWorker.includes("installPackage") &&
			files.packageActionWorker.includes("removePackage") &&
			files.packageActionWorker.includes("updatePackage"),
		"package install/remove/update jobs must execute through a killable worker process",
	],
	[
		files.packageApiClient.includes("trustAccepted: true") &&
			files.clientApp.includes("packageStateRefreshReason") &&
			files.clientApp.includes('recordLocalErrorEvent("Package action failed"') &&
			files.clientApp.includes('this.activityFilter = "errors"') &&
			files.packageJobOutcome.includes("getPackageResourceRefreshReason"),
		"package mutations must send explicit trust confirmation and cancelled/failed jobs must mark package state stale",
	],
	[
		files.packageMarket.includes("parseCatalogCardArticles") && files.packageMarket.includes("data-package-card"),
		"package catalog parser must prefer current pi.dev card metadata before legacy fallback parsing",
	],
	[
		files.packageCatalogCache.includes("getWithMetadata") &&
			files.packageCatalogCache.includes('source: "disk-cache"') &&
			files.packageCatalogCache.includes("totalCount") &&
			files.packageMarket.includes("parseCatalogStats") &&
			files.clientApp.includes("packageCatalog") &&
			files.packageMarketPanel.includes("Showing ${catalog.pageStart}-${catalog.pageEnd} of ${catalog.totalCount} packages") &&
			files.packageMarketPanel.includes("Next page") &&
			files.clientApp.includes("packagePage") &&
			files.clientApp.includes("this.selectedPackage = undefined") &&
			files.browserE2e.includes("package catalog page 2 request") &&
			files.browserE2e.includes("Showing 51-100 of 3379 packages.") &&
			files.browserE2e.includes('getByRole("heading", { name: "Package details" }).waitFor({ state: "detached"') &&
			files.packageRoutes.includes("findCatalogPackage"),
		"package catalog API and UI must expose live/cache/stale source metadata, official result range counts, browser pagination, and clear stale package details",
	],
	[
		files.restartRecovery.includes("recordInterruptedSessionRuntimeEvents") &&
			files.restartRecovery.includes("createRuntimeInterruptedWorkbenchEvent"),
		"server restart recovery must audit interrupted runtimes into the Workbench event store",
	],
	[
		files.sessionRoutes.includes("resume-interrupted") &&
			files.sessionRoutes.includes("getInterruptedPrompt") &&
			files.sessionHistory.includes("interruptedPrompt") &&
			files.clientApp.includes("resumeInterruptedRun") &&
			files.sessionHost.includes("hasInterruptedPrompt"),
		"interrupted sessions must expose a resumable prompt route and visible browser resume action after restart",
	],
	[
		files.healthTest.includes("non-sensitive control plane readiness state") &&
			files.healthTest.includes("PI_AGENT_WEB_DATA_DIR") &&
			files.healthTest.includes("no configured models") &&
			files.healthTest.includes("package jobs have failed"),
		"health response must have non-sensitive and degraded readiness regression tests",
	],
	[
		files.browserE2e.includes("Browser E2E optimistic prompt") &&
			files.browserE2e.includes("pendingPromptResponse") &&
			files.browserE2e.includes("waitFor({ timeout: 200 })"),
		"browser e2e must prove optimistic user prompts render before a slow prompt response completes",
	],
	// NOTE: visual-shell guards below assert app sources only. Asserting that
	// check-browser-e2e.mjs contains its own error strings was self-referential
	// (it verified test text, not app behavior) and made the single combined
	// check unactionable; the e2e script's own execution in `npm run check` is
	// the real guarantee. Scenario-level e2e coverage guards further down keep
	// their browserE2e clauses because they pin functional flows to routes.
	[
		files.clientApp.includes("--brand: #8fded4") &&
			files.clientApp.includes("-webkit-font-smoothing: antialiased") &&
			files.clientApp.includes("grid-template-columns: 224px minmax(0, 1fr)") &&
			files.clientApp.includes("background: var(--bg)") &&
			files.clientApp.includes("justify-content: space-between"),
		"shell must keep the Chat LangChain dark theme tokens and desktop grid",
	],
	[
		files.clientApp.includes("grid-template-columns: 64px minmax(0, 1fr)") &&
			files.clientApp.includes(".shell.sidebar-collapsed .sidebar > .header") &&
			files.clientApp.includes(".shell.sidebar-collapsed .chat-identity.sidebar-hidden") &&
			files.clientApp.includes("flex: 0 0 36px"),
		"collapsed sidebar must keep the 64px mini rail and hide duplicate identity text",
	],
	[
		!files.clientApp.includes(".rail") &&
			!files.clientApp.includes("rail-button") &&
			!files.clientApp.includes("primary.subtle") &&
			files.clientApp.includes("grid-template-columns: 24px minmax(0, 1fr)") === false,
		"legacy rail shell and dashboard grid styles must stay removed",
	],
	[
		files.clientApp.includes("text-transform: uppercase") &&
			files.clientApp.includes("letter-spacing: 0.6px") &&
			files.clientApp.includes("translateY(-1px)") &&
			files.clientApp.includes(".sidebar-refresh") &&
			files.clientApp.includes(".refresh-mark") &&
			files.clientApp.includes("left: 54px") &&
			files.clientApp.includes("opacity: 0") &&
			files.clientApp.includes("pointer-events: none") &&
			files.clientApp.includes(".sidebar > .header:hover .sidebar-refresh") &&
			files.projectNav.includes("sidebar-refresh") &&
			files.projectNav.includes("refresh-mark") &&
			files.projectNav.includes('aria-label="Refresh projects and sessions"'),
		"sidebar header must keep the uppercase Threads label and a hover-revealed accessible refresh button",
	],
	[
		files.clientApp.includes("scrollbar-width: thin") &&
			files.clientApp.includes("scrollbar-width: none") &&
			files.clientApp.includes("::-webkit-scrollbar-thumb") &&
			files.clientApp.includes("box-shadow: 0 1px 0 var(--panel)") &&
			files.clientApp.includes("flex: 1 1 0") &&
			files.clientApp.includes("padding: 8px 12px 58px") &&
			files.clientApp.includes("mask-image: linear-gradient(to bottom, #000 calc(100% - 34px), transparent)") &&
			files.clientApp.includes("min-height: 44px") &&
			files.clientApp.includes("thread-action-dots") &&
			files.projectNav.includes("Start chatting to see your threads here!"),
		"thread rail must keep compact density, internal scrolling, and the footer fade buffer",
	],
	[
		files.clientApp.includes("height: 139px") &&
			files.clientApp.includes("transform: translateY(1px)") &&
			files.clientApp.includes("z-index: 1") &&
			files.clientApp.includes(".resource-link:nth-child(n + 2)") &&
			files.clientApp.includes("grid-template-columns: 32px minmax(0, 1fr)") &&
			files.clientApp.includes("line-height: 15px") &&
			files.clientApp.includes("line-height: 13px") &&
			files.projectNav.includes("package-link") &&
			files.projectNav.includes("action-link") &&
			files.projectNav.includes("docs-link") &&
			files.projectNav.includes("Package Catalog") &&
			files.projectNav.includes("Extensions & Skills") &&
			files.projectNav.includes("Action Palette") &&
			files.projectNav.includes("Commands & Tools") &&
			files.projectNav.includes("Documentation") &&
			files.projectNav.includes("Pi Docs") &&
			!files.projectNav.includes('<span class="resource-icon">'),
		"sidebar footer must keep the fixed 139px resource rail with app-local icon affordances above the thread rail",
	],
	[
		files.clientApp.includes(".chat-identity:not(.sidebar-hidden)") &&
			files.clientApp.includes("width: 200px") &&
			files.sessionHost.includes("Pi Agent Web") &&
			files.sessionHost.includes("π") &&
			files.clientApp.includes("width: 122px") &&
			files.clientApp.includes("color-mix(in oklch, var(--brand) 22%, transparent)") &&
			files.clientApp.includes(".chat-actions .new-chat::before") &&
			files.clientApp.includes("model-settings") &&
			files.clientApp.includes("width: 71px") &&
			files.sessionHost.includes('class="ghost model-settings"') &&
			files.clientApp.includes("dot-menu") &&
			files.clientApp.includes("border: 0") &&
			files.sessionHost.includes('class="dot-menu"'),
		"topbar must keep the Pi Agent Web brand, New Chat pill, Models pill, and icon Workbench trigger",
	],
	[
		files.clientApp.includes('[class~="p-4"]') &&
			files.clientApp.includes("padding-right: 0") &&
			files.clientApp.includes("height: 76px;") &&
			files.clientApp.includes("color-mix(in oklch, var(--brand) 46%, transparent)") &&
			files.clientApp.includes("color-mix(in oklch, var(--brand) 56%, transparent)") &&
			files.clientApp.includes("0 16px 36px") &&
			files.clientApp.includes("padding-left: 0") &&
			files.clientApp.includes("right: 16px") &&
			files.clientApp.includes(".agent-host message-editor button") &&
			files.clientApp.includes('.agent-host message-editor button[class~="w-8"]') &&
			files.clientApp.includes('.agent-host message-editor button[class~="h-8"]:not([class~="w-8"])') &&
			files.clientApp.includes(".px-2.pb-2.flex.items-center.justify-between > div:first-child") &&
			files.clientApp.includes(".px-2.pb-2.flex.items-center.justify-between > div:last-child") &&
			files.sessionHost.includes("Ask Pi Agent anything about this workspace...") &&
			files.sessionHost.includes("ACTIVE_COMPOSER_PLACEHOLDER") &&
			files.sessionHost.includes("syncActiveComposerPlaceholder") &&
			files.sessionHost.includes("MutationObserver") &&
			files.sessionHost.includes("chatPanel.agentInterface.enableThinkingSelector = false"),
		"active composer must keep the centered shell, simplified footer controls, and a stable product placeholder",
	],
	[
		files.clientApp.includes(".shell.workbench-open .agent-host pi-chat-panel") &&
			files.clientApp.includes("calc(100vw - 224px - 490px)") &&
			files.clientApp.includes("background: var(--panel)"),
		"workbench drawer must reserve chat space on the Chat LangChain panel plane",
	],
	[
		files.clientApp.includes("width: min(768px, calc(100% - 40px))") &&
			files.sessionHost.includes('class="empty-mark"') &&
			files.sessionHost.includes('class="empty-host"') &&
			files.sessionHost.includes("composer-preview-shell") &&
			files.sessionHost.includes("composer-preview-add") &&
			files.sessionHost.includes("composer-preview-send") &&
			!files.sessionHost.includes("composer-preview-model") &&
			!files.clientApp.includes("composer-preview-model") &&
			files.clientApp.includes("grid-template-rows: 76px 36px") &&
			files.clientApp.includes("border: 2px solid color-mix(in oklch, var(--brand) 46%, transparent)") &&
			files.clientApp.includes(".composer-preview-pill") &&
			files.clientApp.includes("justify-content: flex-start") &&
			files.clientApp.includes("padding: 0 8px") &&
			files.clientApp.includes("border-radius: 6px") &&
			files.clientApp.includes("transform: translateY(-2px)") &&
			files.clientApp.includes("transform: translateY(18px)") &&
			files.clientApp.includes("color-mix(in oklch, var(--text) 13%, transparent)") &&
			files.clientApp.includes("height: 48px") &&
			files.clientApp.includes("transform: translateY(-4px)") &&
			files.clientApp.includes("top: 270px") &&
			files.clientApp.includes("grid-template-columns: repeat(3, 161px)") &&
			files.clientApp.includes("width: 161px") &&
			files.clientApp.includes("padding: 16px;") &&
			files.clientApp.includes(".empty-description"),
		"empty state must keep the centered composer preview with icon-only actions and the model pill",
	],
	[
		files.clientApp.includes("grid-template-columns: repeat(2, 161px)") &&
			files.clientApp.includes("MOBILE_SIDEBAR_OPEN_STORAGE_KEY") &&
			files.clientApp.includes("handleSidebarViewportChange") &&
			files.clientApp.includes('window.addEventListener("resize", this.handleSidebarViewportChange)') &&
			files.clientApp.includes("grid-template-rows: 100px 36px") &&
			files.clientApp.includes("padding-right: 16px"),
		"mobile layout must keep isolated sidebar persistence and the taller empty composer",
	],
	[
		files.browserE2e.includes("projectCreations") &&
			files.browserE2e.includes('getByPlaceholder("/path/to/project")') &&
			files.browserE2e.includes('getByRole("button", { name: "Add project" })') &&
			files.browserE2e.includes('url.pathname === "/api/projects"'),
		"browser e2e must prove project creation drives the Project -> Workspace -> Session control-plane flow",
	],
	[
		files.browserE2e.includes("sessionActions") &&
			files.browserE2e.includes('.thread-action[title="Archive session"]') &&
			files.browserE2e.includes('.thread-action[title="Restore session"]') &&
			files.sessionRoutes.includes('action === "archive"') &&
			files.sessionRoutes.includes('action === "restore"'),
		"browser e2e must prove session archive and restore lifecycle actions round-trip through the session API",
	],
	[
		files.browserE2e.includes('filter({ hasText: "Abort run" })') &&
			files.browserE2e.includes('filter({ hasText: "Stop run" })') &&
			files.browserE2e.includes("session abort request") &&
			files.browserE2e.includes("session stop request") &&
			files.browserE2e.includes("session stop failure request") &&
			files.browserE2e.includes("Session stop failed") &&
			files.clientApp.includes("runSessionActionRequest") &&
			files.clientApp.includes("recordLocalErrorEvent(result.auditTitle, result.message)") &&
			files.sessionActions.includes("auditTitle: `Session ${options.action} failed`") &&
			files.sessionActionsTest.includes("normalizes request failures for UI audit handling") &&
			files.clientApp.includes("persistLocalWorkbenchEvent") &&
			files.workbenchRoutes.includes('method === "POST" && segments[3] === "activity"') &&
			files.workbenchRoutesTest.includes("persists validated client-originated error activity") &&
			files.clientApp.includes("mergeWorkbenchEvents") &&
			files.clientApp.includes('this.workbenchPanel = "timeline"') &&
			files.sessionLifecycleActions.includes("createSessionActionWorkbenchEvent") &&
			files.sessionLifecycleActions.includes("workbenchEventStore.append") &&
			files.sessionRoutesTest.includes("persists successful session lifecycle actions as workbench activity") &&
			files.sessionLifecycleActions.includes('action === "abort"') &&
			files.sessionLifecycleActions.includes('action === "stop"'),
		"browser e2e and route tests must prove session lifecycle controls round-trip through the session API and are audited",
	],
	[
		files.browserE2e.includes("modelSelections") &&
			files.browserE2e.includes("gpt-5.2-codex") &&
			files.browserE2e.includes('getByText("Select Model")') &&
			files.remoteSession.includes("async setModel") &&
			files.sessionModelActions.includes("setModel"),
		"browser e2e must prove the web-ui model selector routes model changes through the Pi Agent Web session API",
	],
	[
		files.browserE2e.includes("historyRequestsBeforeReload") &&
			files.browserE2e.includes('page.reload({ waitUntil: "domcontentloaded" })') &&
			files.browserE2e.includes("session history request after browser reload") &&
			files.browserE2e.includes("Fixture Workspace") &&
			files.browserE2e.includes("gpt-5.2-codex") &&
			files.clientApp.includes("readPersistedSelection") &&
			files.clientApp.includes("writePersistedSelection"),
		"browser e2e must prove browser reload restores selected project, workspace, session, history, and model state",
	],
	[
		files.browserE2e.includes("Create tetris.html") &&
			files.browserE2e.includes("writeToolMessage") &&
			files.browserE2e.includes("Write renderer fell back to the default JSON tool card") &&
			files.browserE2e.includes("Write renderer exposed raw JSON content field"),
		"browser e2e must prove write tool history uses compact file preview instead of the default JSON card",
	],
	[
		files.browserE2e.includes('getByRole("heading", { name: "Session overview" })') &&
			files.browserE2e.includes("Changed files") &&
			files.browserE2e.includes("README.md") &&
			files.workbenchDrawer.includes("renderOverviewPanel"),
		"browser e2e must prove the Workbench Overview renders workspace files and status counters",
	],
	[
		files.browserE2e.includes("src/demo.ts") &&
			files.browserE2e.includes("+export const demo = true;") &&
			files.browserE2e.includes('getByRole("button", { name: "Diff" })') &&
			files.workbenchDrawer.includes("renderDiffPanel"),
		"browser e2e must prove the Workbench Diff panel renders changed files and patch content",
	],
	[
		files.browserE2e.includes("demo-artifact.html") &&
			files.browserE2e.includes('getByRole("button", { name: "Artifacts" })') &&
			files.browserE2e.includes('getByRole("heading", { name: "Artifact activity" })'),
		"browser e2e must prove persisted artifact activity appears in the Workbench Artifacts panel",
	],
	[
		files.browserE2e.includes("terminal-event-1") &&
			files.browserE2e.includes("npm run check") &&
			files.browserE2e.includes('getByRole("button", { name: "Term" })') &&
			files.clientApp.includes("terminalEvents: this.terminalEvents") &&
			files.workbenchDrawer.includes('event.type === "terminal"'),
		"browser e2e must prove persisted terminal activity appears in the Workbench Terminal panel",
	],
	[
			files.browserE2e.includes("fixture-plugin") &&
			files.browserE2e.includes("pluginActionBodies") &&
			files.browserE2e.includes("Expected plugin action trustAccepted true") &&
			files.clientApp.includes("runTrustedPluginActionFromWorkbench") &&
			files.workbenchCommandClient.includes("runTrustedPluginActionRequest") &&
			files.workbenchCommandClient.includes("confirmPrompt") &&
			files.pluginClient.includes("plugin:${options.pluginId}:action:${options.actionId}") &&
			files.pluginClient.includes("trustAccepted: true") &&
			files.pluginClientTest.includes("posts trusted plugin actions and returns Workbench audit events") &&
			files.workbenchCommandClientTest.includes("requires explicit confirmation before running trusted plugin actions"),
		"browser e2e must prove trusted plugin actions use explicit trust and become visible Workbench audit activity",
	],
	[
		files.browserE2e.includes("pluginPanelBodies") &&
			files.browserE2e.includes("Workspace Info") &&
			files.browserE2e.includes("plugin panel view request") &&
			files.clientApp.includes("viewPluginPanelFromWorkbench") &&
			files.workbenchCommandClient.includes("viewPluginPanelRequest") &&
			files.pluginClient.includes("plugin:${options.pluginId}:panel:${options.panelId}") &&
			files.pluginClientTest.includes("posts plugin panel views and returns Workbench audit events") &&
			files.workbenchCommandClientTest.includes("views plugin panels through declarative panel API") &&
			files.pluginRoutes.includes("viewTrustedPluginPanel") &&
			files.pluginPanelService.includes("createPluginPanelWorkbenchEvent") &&
			files.pluginPanelServiceTest.includes("audits trusted panel views with permitted context only") &&
			files.pluginPanelServiceTest.includes("requires active sessions for session-placed panels"),
		"browser e2e must prove trusted plugin panels are declarative UI slots that become visible Workbench audit activity",
	],
	[
		files.pluginManifest.includes("PluginManifestDiagnostic") &&
			files.pluginManifest.includes("loadPluginManifestResponse") &&
			files.pluginRoutes.includes("loadPluginManifestResponse") &&
			files.clientApp.includes("pluginDiagnostics") &&
			files.workbenchDrawer.includes("Plugin diagnostics") &&
			files.browserE2e.includes("invalid-plugin") &&
			files.browserE2e.includes("Plugin manifest apiVersion must be 1"),
		"plugin manifest load failures must be returned as visible diagnostics instead of silent skips",
	],
	[
		files.browserE2e.includes("extensionUiResponses") &&
			files.browserE2e.includes("Choose runtime mode") &&
			files.browserE2e.includes("Extension needs a runtime mode.") &&
			files.browserE2e.includes("encodeWebSocketTextFrame") &&
			files.browserE2e.includes("extension UI response request") &&
			files.clientApp.includes("applyRemoteDaemonEventState") &&
			files.remoteDaemonEventState.includes('options.event.type === "extension_ui_request"') &&
			files.remoteDaemonEventState.includes("defaultExtensionUiValue") &&
			files.remoteDaemonEventStateTest.includes("opens extension UI requests with the default response value") &&
			files.clientApp.includes("respondExtensionUiRequest") &&
			files.extensionRequestDialog.includes("renderExtensionRequestDialog") &&
			files.browserE2e.includes("assertExtensionDialogVisualContract") &&
			files.clientApp.includes("width: min(420px, calc(100vw - 32px))") &&
			files.clientApp.includes("grid-template-columns: 1fr 1fr"),
		"browser e2e must prove extension ctx.ui requests are delivered over session WS, shown as dialogs, and responded through the server API",
	],
	[
		files.browserE2e.includes("pi-browser-e2e-skill") &&
			files.browserE2e.includes("packageDetailRequests") &&
			files.browserE2e.includes("Package details") &&
			files.browserE2e.includes("Install command") &&
			files.clientApp.includes("viewPackageDetails") &&
			files.browserE2e.includes("/api/packages/pi-browser-e2e-skill"),
		"browser e2e must prove package detail views route through GET /api/packages/:name before install",
	],
	[
		files.browserE2e.includes("pi-privileged-e2e-extension") &&
			files.browserE2e.includes("includes extension code and can affect the Pi runtime") &&
			files.browserE2e.includes("dialog.dismiss") &&
			files.browserE2e.includes("Privileged extension install request was sent after the trust dialog was dismissed"),
		"browser e2e must prove privileged extension installs show an explicit trust prompt and do not install after dismissal",
	],
	[
			files.runtimeResourceActions.includes("createRuntimeResourcePrompt") &&
			files.runtimeResourceActions.includes("canInvokeRuntimeResource") &&
			files.runtimeResourceActions.includes("runtimeResourceActionLabel") &&
			files.runtimeResourceActions.includes("Runtime only") &&
			files.runtimeResourceActions.includes("Disabled") &&
			files.workbenchDrawer.includes("onRunRuntimeResource") &&
			files.browserE2e.includes("Use the Pi skill resource SKILL.md") &&
			files.browserE2e.includes("Runtime extension resource exposed a prompt Use action") &&
			files.browserE2e.includes("runtime skill prompt request") &&
			files.browserE2e.includes("Use the Pi prompt resource release.md") &&
			files.browserE2e.includes("runtime prompt resource request") &&
			files.browserE2e.includes("Run the Pi command resource audit.md") &&
			files.browserE2e.includes("runtime command resource request") &&
			files.browserE2e.includes("Use command audit.md") &&
			files.browserE2e.includes("Disabled runtime skill still exposed a Use action"),
		"browser e2e must prove installed runtime skill, prompt, agent, and command resources can be invoked from the Action palette only while enabled, while extension/theme resources stay runtime-only",
	],
	[
		files.browserE2e.includes("pi-browser-e2e-skill") &&
			files.browserE2e.includes("trustAccepted !== true") &&
			files.browserE2e.includes('button[title="Packages"]') &&
			files.browserE2e.includes("Package jobs"),
		"browser e2e must prove package catalog install flows through an explicit trust gate and completed job",
	],
	[
		files.browserE2e.includes("packageActionBodies") &&
			files.browserE2e.includes("packageCancelledJobIds") &&
			files.browserE2e.includes("package-job-cancel") &&
			files.browserE2e.includes("package cancel request") &&
			files.browserE2e.includes("Reload package resources before trusting installed package state") &&
			files.browserE2e.includes('action === "disable"') &&
			files.browserE2e.includes('action === "enable"') &&
			files.browserE2e.includes('action === "update"') &&
			files.browserE2e.includes('action === "remove"') &&
			files.browserE2e.includes("package disable request") &&
			files.browserE2e.includes("package update job completion") &&
			files.browserE2e.includes("package remove request") &&
			files.browserE2e.includes("package update-all unavailable") &&
			files.browserE2e.includes("Package action failed"),
		"browser e2e must prove package job cancellation plus installed package enable, disable, update, remove, and failed action audit flows refresh UI state",
	],
];

const failures = checks.filter(([passed]) => !passed);
if (failures.length > 0) {
	for (const [, message] of failures) {
		console.error(`Release readiness check failed: ${message}`);
	}
	process.exit(1);
}

console.log(`Pi Agent Web release readiness smoke passed (${checks.length} checks).`);

async function readFiles(pathsByName) {
	const entries = await Promise.all(
		Object.entries(pathsByName).map(async ([name, pathOrPaths]) => {
			const paths = Array.isArray(pathOrPaths) ? pathOrPaths : [pathOrPaths];
			const sources = await Promise.all(paths.map((path) => readFile(resolve(root, path), "utf8")));
			return [name, sources.join("\n")];
		}),
	);
	return Object.fromEntries(entries);
}
