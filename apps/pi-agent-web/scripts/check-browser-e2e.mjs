import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright";

const root = process.cwd();

const bundle = await build({
	entryPoints: ["src/client/app.ts"],
	bundle: true,
	format: "esm",
	platform: "browser",
	write: false,
	logLevel: "silent",
	define: {
		process: JSON.stringify({ env: {} }),
	},
	plugins: [processShimPlugin(), viteCssStubPlugin()],
});

const bundleText = bundle.outputFiles[0]?.text;
if (!bundleText) throw new Error("Expected a browser bundle");

const fixture = createFixtureState();
const sockets = new Set();
const webSockets = new Set();
let resolveHistory;
const pendingHistory = new Promise((resolvePromise) => {
	resolveHistory = resolvePromise;
});
let resolvePromptResponse;
const pendingPromptResponse = new Promise((resolvePromise) => {
	resolvePromptResponse = resolvePromise;
});
let resolvePromptRequest;
const pendingPromptRequest = new Promise((resolvePromise) => {
	resolvePromptRequest = resolvePromise;
});

const server = createServer(async (request, response) => {
	const url = new URL(request.url || "/", "http://127.0.0.1");
	try {
		if (request.method === "GET" && url.pathname === "/") {
			send(
				response,
				200,
				"text/html",
				'<!doctype html><html><body style="margin:0"><pi-agent-web-app></pi-agent-web-app><script type="module" src="/bundle.js"></script></body></html>',
			);
			return;
		}
		if (request.method === "GET" && url.pathname === "/bundle.js") {
			send(response, 200, "text/javascript", bundleText);
			return;
		}
		if (url.pathname.startsWith("/api/")) {
			await handleApi(request, response, url, fixture);
			return;
		}
		sendJson(response, 404, { error: "Not found" });
	} catch (error) {
		sendJson(response, 500, { error: error instanceof Error ? error.message : String(error) });
	}
});

server.on("connection", (socket) => {
	sockets.add(socket);
	socket.once("close", () => sockets.delete(socket));
});

server.on("upgrade", (request, socket) => {
	const url = new URL(request.url || "/", "http://127.0.0.1");
	if (!url.pathname.endsWith("/events")) {
		socket.destroy();
		return;
	}
	const key = request.headers["sec-websocket-key"];
	if (typeof key !== "string") {
		socket.destroy();
		return;
	}
	const accept = createHash("sha1")
		.update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
		.digest("base64");
	socket.write(
		[
			"HTTP/1.1 101 Switching Protocols",
			"Upgrade: websocket",
			"Connection: Upgrade",
			`Sec-WebSocket-Accept: ${accept}`,
			"",
			"",
		].join("\r\n"),
	);
	webSockets.add(socket);
	socket.once("close", () => webSockets.delete(socket));
});

await new Promise((resolvePromise) => server.listen(0, "127.0.0.1", resolvePromise));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Expected a TCP test server");

// Launch inside try/finally so a failed Chromium launch (missing browser,
// sandbox restrictions) still tears down the listening HTTP server.
let browser;

try {
	browser = await chromium.launch({ headless: true, timeout: 30_000 });
	const page = await browser.newPage({ viewport: { width: 1440, height: 982 } });
	const pageConsoleIssues = [];
	page.on("console", (message) => {
		const type = message.type();
		if (type === "error" || type === "warning") {
			const text = message.text();
			if (!text.startsWith("Failed to load resource: the server responded with a status of ")) {
				pageConsoleIssues.push(`${type}: ${text}`);
			}
		}
	});
	page.on("pageerror", (error) => {
		pageConsoleIssues.push(`pageerror: ${error.message}`);
	});
	await page.goto(`http://127.0.0.1:${address.port}/`, { waitUntil: "domcontentloaded" });
	await page.getByPlaceholder("/path/to/project").waitFor({ timeout: 5_000 });
	await assertShellVisualContract(page);
	await assertDesktopCollapsedShellVisualContract(page);
	await assertMobileSidebarVisualContract(browser, address.port);
	await page.getByText("Projects").waitFor({ timeout: 5_000 });
	await page.getByPlaceholder("/path/to/project").fill(fixture.project.path);
	await page.getByRole("button", { name: "Add project" }).click();
	await waitFor(() => fixture.projectCreations.length === 1, "project creation request");
	const projectCreation = fixture.projectCreations[0];
	if (projectCreation.path !== fixture.project.path) {
		throw new Error(`Expected project creation path ${fixture.project.path}, got ${projectCreation.path}`);
	}
	const mainNewChatButton = page.locator(".chat-actions").getByRole("button", { name: "New Chat" });
	await mainNewChatButton.waitFor({ timeout: 5_000 });
	await mainNewChatButton.click();
	await page.getByText("Loading session").waitFor({ timeout: 5_000 });
	resolveHistory();
	await page.locator("pi-chat-panel").waitFor({ timeout: 5_000 });
	await assertActiveChatVisualContract(page);
	await assertMobileActiveChatVisualContract(page);
	await page.getByText("Hydrating JSONL history.").waitFor({ state: "detached", timeout: 5_000 });
	if (fixture.sessions.length !== 1) throw new Error(`Expected one created session, got ${fixture.sessions.length}`);
	await assertThreadRailDensity(page);
	const sessionNavItem = page.locator(".sidebar .item").filter({ hasText: "New session" }).first();
	const sessionNavAction = sessionNavItem.locator(".thread-action");
	await sessionNavItem.hover();
	await sessionNavAction.click();
	await waitFor(() => fixture.sessionActions.includes("archive"), "session archive request");
	await sessionNavItem.locator('.thread-action[title="Restore session"]').waitFor({ timeout: 5_000 });
	await sessionNavItem.hover();
	await sessionNavAction.click();
	await waitFor(() => fixture.sessionActions.includes("restore"), "session restore request");
	await sessionNavItem.locator('.thread-action[title="Archive session"]').waitFor({ timeout: 5_000 });
	await page.getByRole("button", { name: "Workbench" }).click();
	await page.locator(".workbench").getByRole("button", { name: "Actions" }).click();
	await page.locator(".panel-card").filter({ hasText: "Abort run" }).getByRole("button", { name: "Run" }).click();
	await waitFor(() => fixture.sessionActions.includes("abort"), "session abort request");
	await page.locator(".chat-actions").getByRole("button", { name: "Abort" }).waitFor({ state: "detached", timeout: 5_000 });
	await page.locator(".panel-card").filter({ hasText: "Stop run" }).getByRole("button", { name: "Run" }).click();
	await waitFor(() => fixture.sessionActions.includes("stop"), "session stop request");
	await page.locator(".chat-actions").filter({ hasText: "stopped" }).waitFor({ timeout: 5_000 });
	await assertWorkbenchAvoidsChatInput(page);
	fixture.failNextStop = true;
	await page.locator(".panel-card").filter({ hasText: "Stop run" }).getByRole("button", { name: "Run" }).click();
	await waitFor(() => fixture.sessionActionFailures.includes("stop"), "session stop failure request");
	await page.getByRole("button", { name: "Timeline" }).click();
	await page.locator(".activity-row").filter({ hasText: "Session stop failed" }).filter({ hasText: "stop unavailable" }).waitFor({
		timeout: 5_000,
	});
	const writeToolMessage = page.locator("tool-message").filter({ hasText: "tetris.html" });
	await writeToolMessage.waitFor({ timeout: 5_000 });
	await writeToolMessage.getByText("12 lines").waitFor({ timeout: 5_000 });
	await page.getByText("<section>1</section>").waitFor({ timeout: 5_000 });
	const chatText = (await page.locator("pi-chat-panel").textContent()) ?? "";
	if (chatText.includes("<section>11</section>")) throw new Error("Write renderer exposed content past preview limit");
	if (chatText.includes('"content"')) throw new Error("Write renderer exposed raw JSON content field");
	if (chatText.includes("Successfully wrote 10003 bytes")) throw new Error("Write renderer exposed verbose success output");
	if (chatText.includes("Tool Call") || chatText.includes("Input") || chatText.includes("Output")) {
		throw new Error("Write renderer fell back to the default JSON tool card");
	}
	await waitFor(() => webSockets.size > 0, "session event WebSocket");
	broadcastExtensionUiRequest(fixture);
	await page.getByRole("dialog", { name: "Choose runtime mode" }).waitFor({ timeout: 5_000 });
	await assertExtensionDialogVisualContract(page);
	await page.getByText("Extension needs a runtime mode.").waitFor({ timeout: 5_000 });
	await page.locator(".modal select").selectOption("safe");
	await page.getByRole("button", { name: "Send" }).click();
	await waitFor(() => fixture.extensionUiResponses.length === 1, "extension UI response request");
	const extensionUiResponse = fixture.extensionUiResponses[0];
	if (extensionUiResponse.sessionId !== fixture.sessions[0]?.id || extensionUiResponse.value !== "safe") {
		throw new Error(
			`Expected extension UI response safe for ${fixture.sessions[0]?.id}, got ${extensionUiResponse.sessionId}/${extensionUiResponse.value}`,
		);
	}
	await page.getByRole("dialog", { name: "Choose runtime mode" }).waitFor({ state: "detached", timeout: 5_000 });
	await page.getByRole("button", { name: /gpt-5\.3-codex/ }).click();
	await page.getByText("Select Model").waitFor({ timeout: 5_000 });
	await assertModelSelectorDialogContract(page);
	await page.getByPlaceholder("Search models...").fill("gpt-5.2-codex");
	await page.locator("[data-model-item]").filter({ hasText: "gpt-5.2-codex" }).first().click();
	await waitFor(() => fixture.modelSelections.length === 1, "model selection request");
	const modelSelection = fixture.modelSelections[0];
	if (modelSelection.provider !== "openai-codex" || modelSelection.id !== "gpt-5.2-codex") {
		throw new Error(`Expected model selection openai-codex/gpt-5.2-codex, got ${modelSelection.provider}/${modelSelection.id}`);
	}
	await page.getByRole("button", { name: /gpt-5\.2-codex/ }).waitFor({ timeout: 5_000 });
	const historyRequestsBeforeReload = fixture.historyRequestCount;
	await page.reload({ waitUntil: "domcontentloaded" });
	await waitFor(() => fixture.historyRequestCount > historyRequestsBeforeReload, "session history request after browser reload");
	await page.locator(".sidebar .item.active").filter({ hasText: "Fixture Project" }).waitFor({ timeout: 5_000 });
	await page.locator(".sidebar .item.active").filter({ hasText: "Fixture Workspace" }).waitFor({ timeout: 5_000 });
	await page.locator(".sidebar .item.active").filter({ hasText: "New session" }).waitFor({ timeout: 5_000 });
	await page.locator("pi-chat-panel").waitFor({ timeout: 5_000 });
	await page.getByRole("button", { name: /gpt-5\.2-codex/ }).waitFor({ timeout: 5_000 });
	await page.locator("tool-message").filter({ hasText: "tetris.html" }).waitFor({ timeout: 5_000 });
	await page.locator('button[title="Actions"]').click();
	await page.getByRole("button", { name: "Overview" }).click();
	await page.getByRole("heading", { name: "Session overview" }).waitFor({ timeout: 5_000 });
	await page.locator(".kv-row").filter({ hasText: "Changed files" }).filter({ hasText: "1" }).waitFor({ timeout: 5_000 });
	await page.getByRole("heading", { name: "Files" }).waitFor({ timeout: 5_000 });
	await page.locator(".file-row").filter({ hasText: "src" }).filter({ hasText: "dir" }).waitFor({ timeout: 5_000 });
	await page.locator(".file-row").filter({ hasText: "README.md" }).filter({ hasText: "file" }).waitFor({ timeout: 5_000 });
	await page.locator(".kv-row").filter({ hasText: "Runtime resources" }).filter({ hasText: "0" }).waitFor({ timeout: 5_000 });
	await page.getByRole("button", { name: "Diff" }).click();
	await page.getByRole("heading", { name: "Diff viewer" }).waitFor({ timeout: 5_000 });
	await page.getByRole("button", { name: /src\/demo\.ts/ }).waitFor({ timeout: 5_000 });
	await page.locator(".diff-body").filter({ hasText: "+export const demo = true;" }).waitFor({ timeout: 5_000 });
	await page.locator('button[title="Actions"]').click();
	await page.getByRole("button", { name: "Term" }).click();
	await page.getByRole("heading", { name: "Terminal activity" }).waitFor({ timeout: 5_000 });
	await page.getByText("npm run check").waitFor({ timeout: 5_000 });
	await page.locator('button[title="Actions"]').click();
	await page.getByRole("button", { name: "Artifacts" }).click();
	await page.getByRole("heading", { name: "Artifact activity" }).waitFor({ timeout: 5_000 });
	await page.getByText("create demo-artifact.html").waitFor({ timeout: 5_000 });
	await page.locator(".workbench").getByRole("button", { name: "Actions" }).click();
	await page.getByText("Plugin diagnostics").waitFor({ timeout: 5_000 });
	await page.getByText("invalid-plugin").waitFor({ timeout: 5_000 });
	await page.getByText("Plugin manifest apiVersion must be 1").waitFor({ timeout: 5_000 });
	const pluginPanelCard = page
		.locator(".panel-card")
		.filter({ hasText: "Workspace Info" })
		.filter({ hasText: "Fixture Plugin" });
	await pluginPanelCard.getByRole("button", { name: "View" }).click();
	await waitFor(() => fixture.pluginPanelBodies.length === 1, "plugin panel view request");
	const pluginPanelBody = fixture.pluginPanelBodies[0];
	if (pluginPanelBody.workspaceId !== fixture.workspace.id) {
		throw new Error(`Expected plugin panel workspaceId ${fixture.workspace.id}, got ${pluginPanelBody.workspaceId}`);
	}
	await page.getByRole("button", { name: "Timeline" }).click();
	await page.getByText("Fixture Plugin / Workspace Info").waitFor({ timeout: 5_000 });
	await page.locator(".workbench").getByRole("button", { name: "Actions" }).click();
	page.once("dialog", async (dialog) => {
		if (!dialog.message().includes("Run trusted plugin action Fixture Plugin / Summarize?")) {
			throw new Error(`Unexpected plugin action trust dialog: ${dialog.message()}`);
		}
		await dialog.accept();
	});
	const pluginActionCard = page.locator(".panel-card").filter({ hasText: "Summarize" }).filter({ hasText: "Fixture Plugin" });
	await pluginActionCard.getByRole("button", { name: "Run" }).click();
	await waitFor(() => fixture.pluginActionBodies.length === 1, "plugin action request");
	const pluginActionBody = fixture.pluginActionBodies[0];
	if (pluginActionBody.trustAccepted !== true) throw new Error("Expected plugin action trustAccepted true");
	if (pluginActionBody.sessionId !== fixture.sessions[0]?.id) {
		throw new Error(`Expected plugin action sessionId ${fixture.sessions[0]?.id}, got ${pluginActionBody.sessionId}`);
	}
	await page.getByRole("button", { name: "Timeline" }).click();
	await page.getByText("Fixture Plugin / Summarize").waitFor({ timeout: 5_000 });

	const prompt = "Browser E2E optimistic prompt";
	const textarea = page.getByPlaceholder("Ask Pi Agent anything about this workspace...");
	await textarea.waitFor({ timeout: 5_000 });
	await textarea.fill(prompt);
	await textarea.press("Enter");
	await pendingPromptRequest;
	await page.getByText(prompt).waitFor({ timeout: 200 });
	resolvePromptResponse();
	await waitFor(() => fixture.prompts.includes(prompt), "prompt POST body");

	await page.locator('button[title="Packages"]').click();
	await page.getByText("Pi package market").waitFor({ timeout: 5_000 });
	await page.getByText("Showing 1-50 of 3379 packages.").waitFor({ timeout: 5_000 });
	const catalogPanel = page.locator("section.panel").filter({ has: page.getByRole("heading", { name: "Catalog" }) });
	const packageCard = catalogPanel.locator(".package-card").filter({ hasText: "pi-browser-e2e-skill" }).first();
	await packageCard.getByRole("button", { name: "Details" }).click();
	await waitFor(() => fixture.packageDetailRequests.includes("pi-browser-e2e-skill"), "package detail request before pagination");
	await page.getByRole("heading", { name: "Package details" }).waitFor({ timeout: 5_000 });
	await page.getByRole("button", { name: "Next page" }).click();
	await waitFor(() => fixture.packageCatalogRequests.some((request) => request.page === "2"), "package catalog page 2 request");
	await page.getByText("Showing 51-100 of 3379 packages.").waitFor({ timeout: 5_000 });
	await page.getByText("pi-browser-e2e-prompt").waitFor({ timeout: 5_000 });
	await page.getByRole("heading", { name: "Package details" }).waitFor({ state: "detached", timeout: 5_000 });
	await page.getByRole("button", { name: "Previous page" }).click();
	await waitFor(
		() => fixture.packageCatalogRequests.filter((request) => request.page === "1").length >= 2,
		"package catalog page 1 request",
	);
	await page.getByText("Showing 1-50 of 3379 packages.").waitFor({ timeout: 5_000 });
	page.once("dialog", async (dialog) => {
		if (!dialog.message().includes("Update all project packages?")) {
			throw new Error(`Unexpected package update-all trust dialog: ${dialog.message()}`);
		}
		await dialog.accept();
	});
	await page.getByRole("button", { name: "Update all" }).click();
	await waitFor(() => fixture.packageUpdateAllFailureCount === 1, "package update-all failure request");
	await page.getByRole("button", { name: "Timeline" }).click();
	await page.getByText("Package action failed").waitFor({ timeout: 5_000 });
	await page.getByText("package update-all unavailable").waitFor({ timeout: 5_000 });
	await page.locator('button[title="Packages"]').click();
	await page.getByRole("heading", { name: "Package jobs" }).waitFor({ timeout: 5_000 });
	const packageJobsPanel = page.locator("section.panel").filter({ has: page.getByRole("heading", { name: "Package jobs" }) });
	const cancellableJobCard = packageJobsPanel.locator(".package-card").filter({ hasText: "install npm:pi-cancellable-e2e-skill" });
	await cancellableJobCard.getByRole("button", { name: "Cancel" }).click();
	await waitFor(() => fixture.packageCancelledJobIds.includes("package-job-cancel"), "package cancel request");
	await cancellableJobCard.locator(".chip").filter({ hasText: "cancelled" }).waitFor({ timeout: 5_000 });
	await page.getByText("Package job package-job-cancel was cancelled. Reload package resources before trusting installed package state.").waitFor({
		timeout: 5_000,
	});
	const privilegedPackageCard = catalogPanel.locator(".package-card").filter({ hasText: "pi-privileged-e2e-extension" }).first();
	const installRequestsBeforePrivilegedPrompt = fixture.packageInstallBodies.length;
	page.once("dialog", async (dialog) => {
		if (!dialog.message().includes("pi-privileged-e2e-extension includes extension code and can affect the Pi runtime.")) {
			throw new Error(`Unexpected privileged package trust dialog: ${dialog.message()}`);
		}
		await dialog.dismiss();
	});
	await privilegedPackageCard.getByRole("button", { name: "Install" }).click();
	await page.waitForTimeout(50);
	if (fixture.packageInstallBodies.length !== installRequestsBeforePrivilegedPrompt) {
		throw new Error("Privileged extension install request was sent after the trust dialog was dismissed");
	}
	await packageCard.getByRole("button", { name: "Details" }).click();
	await waitFor(
		() => fixture.packageDetailRequests.filter((name) => name === "pi-browser-e2e-skill").length >= 2,
		"package detail request",
	);
	const packageDetailsPanel = page.locator("section.panel").filter({ has: page.getByRole("heading", { name: "Package details" }) });
	await packageDetailsPanel.waitFor({ timeout: 5_000 });
	await packageDetailsPanel
		.locator(".package-card")
		.filter({ hasText: "Install command" })
		.filter({ hasText: "pi install npm:pi-browser-e2e-skill" })
		.waitFor({ timeout: 5_000 });
	await packageDetailsPanel
		.getByText("Skills can alter agent behavior and require explicit trust before installation.")
		.waitFor({
			timeout: 5_000,
		});
	page.once("dialog", async (dialog) => {
		if (!dialog.message().includes("Install npm:pi-browser-e2e-skill?")) {
			throw new Error(`Unexpected package trust dialog: ${dialog.message()}`);
		}
		await dialog.accept();
	});
	await packageCard.getByRole("button", { name: "Install" }).click();
	await waitFor(() => fixture.packageInstallBodies.length === 1, "package install request");
	const installBody = fixture.packageInstallBodies[0];
	if (installBody.source !== "npm:pi-browser-e2e-skill") {
		throw new Error(`Expected package install source npm:pi-browser-e2e-skill, got ${installBody.source}`);
	}
	if (installBody.scope !== "project") throw new Error(`Expected package scope project, got ${installBody.scope}`);
	if (installBody.trustAccepted !== true) throw new Error("Expected package install trustAccepted true");
	await page.getByText("completed").waitFor({ timeout: 5_000 });
	await page.locator(".resource-row").filter({ hasText: "SKILL.md" }).waitFor({ timeout: 5_000 });
	await page.locator(".workbench").getByRole("button", { name: "Actions" }).click();
	const extensionActionCard = page
		.locator(".panel-card")
		.filter({ hasText: "extension.ts" })
		.filter({ hasText: "npm:pi-browser-e2e-skill" });
	await extensionActionCard.getByRole("button", { name: "Runtime only" }).waitFor({ timeout: 5_000 });
	if (await extensionActionCard.getByRole("button", { name: "Use" }).count()) {
		throw new Error("Runtime extension resource exposed a prompt Use action");
	}
	const skillActionCard = page.locator(".panel-card").filter({ hasText: "SKILL.md" }).filter({ hasText: "npm:pi-browser-e2e-skill" });
	await skillActionCard.getByRole("button", { name: "Use" }).click();
	await waitFor(
		() => fixture.prompts.some((value) => value.includes("Use the Pi skill resource SKILL.md")),
		"runtime skill prompt request",
	);
	const promptActionCard = page.locator(".panel-card").filter({ hasText: "release.md" }).filter({ hasText: "npm:pi-browser-e2e-skill" });
	await promptActionCard.getByRole("button", { name: "Use" }).click();
	await waitFor(
		() => fixture.prompts.some((value) => value.includes("Use the Pi prompt resource release.md")),
		"runtime prompt resource request",
	);
	const commandActionCard = page.locator(".panel-card").filter({ hasText: "audit.md" }).filter({ hasText: "npm:pi-browser-e2e-skill" });
	await commandActionCard.getByRole("button", { name: "Use" }).click();
	await waitFor(
		() => fixture.prompts.some((value) => value.includes("Run the Pi command resource audit.md")),
		"runtime command resource request",
	);
	await page.getByRole("button", { name: "Timeline" }).click();
	await page.getByText("Use skill SKILL.md").waitFor({ timeout: 5_000 });
	await page.getByText("Use prompt release.md").waitFor({ timeout: 5_000 });
	await page.getByText("Use command audit.md").waitFor({ timeout: 5_000 });
	await page.locator('button[title="Packages"]').click();
	const installedPackageCard = page
		.locator(".package-card")
		.filter({ hasText: "npm:pi-browser-e2e-skill" })
		.filter({ has: page.getByRole("button", { name: "Disable" }) })
		.first();
	page.once("dialog", async (dialog) => {
		if (!dialog.message().includes("Disable npm:pi-browser-e2e-skill in project package settings?")) {
			throw new Error(`Unexpected package disable trust dialog: ${dialog.message()}`);
		}
		await dialog.accept();
	});
	await installedPackageCard.getByRole("button", { name: "Disable" }).click();
	await waitFor(() => fixture.packageActionBodies.some((body) => body.action === "disable"), "package disable request");
	await installedPackageCard.locator(".chip").filter({ hasText: "disabled" }).waitFor({ timeout: 5_000 });
	await page.locator(".workbench").getByRole("button", { name: "Actions" }).click();
	const disabledSkillActionCard = page.locator(".panel-card").filter({ hasText: "SKILL.md" }).filter({ hasText: "npm:pi-browser-e2e-skill" });
	await disabledSkillActionCard.getByRole("button", { name: "Disabled" }).waitFor({ timeout: 5_000 });
	if (await disabledSkillActionCard.getByRole("button", { name: "Use" }).count()) {
		throw new Error("Disabled runtime skill still exposed a Use action");
	}
	await page.locator('button[title="Packages"]').click();
	page.once("dialog", async (dialog) => {
		if (!dialog.message().includes("Enable npm:pi-browser-e2e-skill in project package settings?")) {
			throw new Error(`Unexpected package enable trust dialog: ${dialog.message()}`);
		}
		await dialog.accept();
	});
	await installedPackageCard.getByRole("button", { name: "Enable" }).click();
	await waitFor(() => fixture.packageActionBodies.some((body) => body.action === "enable"), "package enable request");
	await installedPackageCard.locator(".chip").filter({ hasText: "enabled" }).waitFor({ timeout: 5_000 });
	page.once("dialog", async (dialog) => {
		if (!dialog.message().includes("Update npm:pi-browser-e2e-skill?")) {
			throw new Error(`Unexpected package update trust dialog: ${dialog.message()}`);
		}
		await dialog.accept();
	});
	await installedPackageCard.getByRole("button", { name: "Update" }).click();
	await waitFor(() => fixture.packageActionBodies.some((body) => body.action === "update"), "package update request");
	await waitFor(
		() => fixture.packageJobs.some((job) => job.action === "update" && job.status === "completed"),
		"package update job completion",
	);
	page.once("dialog", async (dialog) => {
		if (!dialog.message().includes("Remove npm:pi-browser-e2e-skill from project package settings?")) {
			throw new Error(`Unexpected package remove trust dialog: ${dialog.message()}`);
		}
		await dialog.accept();
	});
	await installedPackageCard.getByRole("button", { name: "Remove" }).click();
	await waitFor(() => fixture.packageActionBodies.some((body) => body.action === "remove"), "package remove request");
	await page.getByText("No packages installed in this scope.").waitFor({ timeout: 5_000 });
	if (pageConsoleIssues.length > 0) {
		throw new Error(`Expected browser e2e to stay console-clean, got ${JSON.stringify(pageConsoleIssues)}`);
	}

	console.log(
		"Pi Agent Web browser e2e smoke passed (Add project -> workspace -> New Chat -> archive/restore -> abort/stop -> hydrate -> extension UI request -> model selector -> reload restore -> write preview -> overview -> diff viewer -> terminal activity -> artifact activity -> plugin diagnostics -> trusted plugin panel/action -> optimistic prompt -> package catalog pagination -> package job cancel -> privileged extension trust prompt -> package details -> runtime skill/prompt/command actions -> disabled runtime resource guard -> trusted package install/manage).",
	);
} finally {
	await browser?.close();
	for (const socket of sockets) socket.destroy();
	await new Promise((resolvePromise) => server.close(resolvePromise));
}

async function handleApi(request, response, url, state) {
	if (request.method === "GET" && url.pathname === "/api/projects") return sendJson(response, 200, { projects: state.projects });
	if (request.method === "POST" && url.pathname === "/api/projects") {
		const body = JSON.parse(await readRequestBody(request));
		state.projectCreations.push(body);
		state.projects = [state.project];
		return sendJson(response, 201, { project: state.project });
	}
	if (request.method === "GET" && url.pathname === "/api/plugins/manifest") {
		return sendJson(response, 200, { plugins: state.plugins, diagnostics: state.pluginDiagnostics });
	}
	if (request.method === "GET" && url.pathname === "/api/models") return sendJson(response, 200, { models: state.models });
	if (request.method === "GET" && url.pathname === `/api/projects/${state.project.id}/workspaces`) {
		return sendJson(response, 200, { workspaces: [state.workspace] });
	}
	if (request.method === "GET" && url.pathname === `/api/workspaces/${state.workspace.id}/sessions`) {
		return sendJson(response, 200, { sessions: state.sessions });
	}
	if (request.method === "POST" && url.pathname === `/api/workspaces/${state.workspace.id}/sessions`) {
		await readRequestBody(request);
		const session = createSessionSummary(state);
		state.sessions = [session];
		return sendJson(response, 201, { session });
	}
	const session = state.sessions[0];
	if (session && request.method === "POST" && url.pathname === `/api/workspaces/${state.workspace.id}/sessions/${session.id}/archive`) {
		session.archived = true;
		state.sessionActions.push("archive");
		return sendJson(response, 200, { ok: true });
	}
	if (session && request.method === "POST" && url.pathname === `/api/workspaces/${state.workspace.id}/sessions/${session.id}/restore`) {
		session.archived = false;
		state.sessionActions.push("restore");
		return sendJson(response, 200, { ok: true });
	}
	if (session && request.method === "POST" && url.pathname === `/api/workspaces/${state.workspace.id}/sessions/${session.id}/abort`) {
		session.status = "idle";
		state.sessionActions.push("abort");
		return sendJson(response, 200, { ok: true });
	}
	if (session && request.method === "POST" && url.pathname === `/api/workspaces/${state.workspace.id}/sessions/${session.id}/stop`) {
		if (state.failNextStop) {
			state.failNextStop = false;
			state.sessionActionFailures.push("stop");
			return sendJson(response, 503, { error: "stop unavailable" });
		}
		session.status = "stopped";
		state.sessionActions.push("stop");
		return sendJson(response, 200, { ok: true });
	}
	if (request.method === "GET" && url.pathname === `/api/workspaces/${state.workspace.id}/files`) {
		return sendJson(response, 200, {
			files: [
				{ name: "src", path: `${state.workspace.path}/src`, kind: "directory" },
				{ name: "README.md", path: `${state.workspace.path}/README.md`, kind: "file" },
			],
		});
	}
	if (request.method === "GET" && url.pathname === `/api/workspaces/${state.workspace.id}/git-status`) {
		return sendJson(response, 200, { git: { available: true, branch: "main", lines: [" M src/demo.ts"] } });
	}
	if (request.method === "GET" && url.pathname === `/api/workspaces/${state.workspace.id}/git-diff`) {
		return sendJson(response, 200, {
			diff: {
				available: true,
				branch: "main",
				files: [
					{
						path: "src/demo.ts",
						status: "modified",
						additions: 1,
						deletions: 1,
						diff: ["@@ -1 +1 @@", "-export const demo = false;", "+export const demo = true;"].join("\n"),
					},
				],
			},
		});
	}
	if (request.method === "GET" && url.pathname === `/api/workspaces/${state.workspace.id}/activity`) {
		return sendJson(response, 200, { events: state.workbenchEvents });
	}
	if (request.method === "GET" && url.pathname === "/api/packages/catalog") {
		const page = url.searchParams.get("page") || "1";
		state.packageCatalogRequests.push({ page });
		return sendJson(response, 200, {
			packages: page === "2" ? state.catalogPage2Packages : state.catalogPackages,
			catalog: {
				source: "live",
				cached: false,
				stale: false,
				updatedAt: "2026-05-31T00:00:02.000Z",
				pageStart: page === "2" ? 51 : 1,
				pageEnd: page === "2" ? 100 : 50,
				totalCount: 3379,
			},
		});
	}
	if (request.method === "GET" && url.pathname === "/api/packages/pi-browser-e2e-skill") {
		state.packageDetailRequests.push("pi-browser-e2e-skill");
		return sendJson(response, 200, {
			package: state.catalogPackages.find((pkg) => pkg.name === "pi-browser-e2e-skill"),
		});
	}
	if (request.method === "GET" && url.pathname === "/api/packages/installed") {
		return sendJson(response, 200, { packages: state.installedPackages });
	}
	if (request.method === "GET" && url.pathname === "/api/packages/jobs") return sendJson(response, 200, { jobs: state.packageJobs });
	if (request.method === "POST" && url.pathname === "/api/packages/install") {
		const body = JSON.parse(await readRequestBody(request));
		state.packageInstallBodies.push(body);
		state.packageActionBodies.push({ action: "install", ...body });
		const job = createPackageJob("package-job-1", "install", body.source, body.scope, body.workspaceId);
		state.packageJobs = [job];
		return sendJson(response, 202, { job });
	}
	if (request.method === "POST" && (url.pathname === "/api/packages/disable" || url.pathname === "/api/packages/enable")) {
		const body = JSON.parse(await readRequestBody(request));
		const enabled = url.pathname.endsWith("/enable");
		state.packageActionBodies.push({ action: enabled ? "enable" : "disable", ...body });
		state.installedPackages = state.installedPackages.map((pkg) =>
			pkg.source === body.source ? { ...pkg, enabled } : pkg,
		);
		return sendJson(response, 200, {
			packages: state.installedPackages,
			result: {
				action: enabled ? "enable" : "disable",
				source: body.source,
				scope: body.scope,
				events: [`${enabled ? "enabled" : "disabled"} ${body.source}`],
			},
		});
	}
	if (request.method === "POST" && url.pathname === "/api/packages/remove") {
		const body = JSON.parse(await readRequestBody(request));
		state.packageActionBodies.push({ action: "remove", ...body });
		state.installedPackages = state.installedPackages.filter((pkg) => pkg.source !== body.source);
		return sendJson(response, 200, {
			result: {
				action: "remove",
				source: body.source,
				scope: body.scope,
				removed: true,
				events: [`removed ${body.source}`],
			},
		});
	}
	if (request.method === "POST" && url.pathname === "/api/packages/update") {
		const body = JSON.parse(await readRequestBody(request));
		state.packageActionBodies.push({ action: "update", ...body });
		if (body.source === undefined) {
			state.packageUpdateAllFailureCount += 1;
			return sendJson(response, 503, { error: "package update-all unavailable" });
		}
		const job = createPackageJob("package-job-2", "update", body.source, body.scope, body.workspaceId);
		state.packageJobs = [job, ...state.packageJobs];
		return sendJson(response, 202, { job });
	}
	if (request.method === "POST" && url.pathname === "/api/plugins/fixture-plugin/actions/summarize") {
		const body = JSON.parse(await readRequestBody(request));
		state.pluginActionBodies.push(body);
		return sendJson(response, 202, {
			ok: true,
			pluginId: "fixture-plugin",
			actionId: "summarize",
			sessionId: body.sessionId,
		});
	}
	if (request.method === "POST" && url.pathname === "/api/plugins/fixture-plugin/panels/workspace-info") {
		const body = JSON.parse(await readRequestBody(request));
		state.pluginPanelBodies.push(body);
		return sendJson(response, 200, {
			panel: state.plugins[0].panels[0],
		});
	}
	if (request.method === "POST" && url.pathname === "/api/extension-ui/extension-request-1/respond") {
		const body = JSON.parse(await readRequestBody(request));
		state.extensionUiResponses.push(body);
		return sendJson(response, 200, {
			response: {
				id: "extension-request-1",
				sessionId: body.sessionId,
				value: body.value,
				respondedAt: Date.now(),
			},
		});
	}
	if (request.method === "POST" && url.pathname === "/api/packages/jobs/package-job-cancel/cancel") {
		state.packageCancelledJobIds.push("package-job-cancel");
		const cancelledJob = {
			...createCancellablePackageJob(),
			status: "cancelled",
			events: ["cancelled:Package job cancelled"],
			updatedAt: "2026-05-31T00:00:05.000Z",
		};
		state.packageJobs = [cancelledJob, ...state.packageJobs.filter((job) => job.id !== "package-job-cancel")];
		return sendJson(response, 200, { job: cancelledJob });
	}
	if (request.method === "GET" && url.pathname.startsWith("/api/packages/jobs/package-job-")) {
		const jobId = url.pathname.split("/").pop();
		const currentJob = state.packageJobs.find((job) => job.id === jobId);
		if (!currentJob) return sendJson(response, 404, { error: "Not found" });
		const completedJob = {
			...currentJob,
			status: "completed",
			events:
				currentJob.action === "install"
					? ["installed npm:pi-browser-e2e-skill", "loaded skills/e2e-skill/SKILL.md"]
					: ["updated npm:pi-browser-e2e-skill", "reloaded skills/e2e-skill/SKILL.md"],
			updatedAt: "2026-05-31T00:00:04.000Z",
		};
		state.packageJobs = [completedJob, ...state.packageJobs.filter((job) => job.id !== completedJob.id)];
		if (currentJob.action === "install") state.installedPackages = [createInstalledPackage()];
		return sendJson(response, 200, { job: completedJob });
	}
	if (request.method === "GET" && url.pathname === "/api/runtime/resources") {
		const installed = state.installedPackages[0];
		return sendJson(response, 200, {
			resources: {
				extensions: installed ? [createRuntimeExtensionResource(installed.enabled)] : [],
				skills: installed ? [createRuntimeSkillResource(installed.enabled)] : [],
				prompts: installed ? [createRuntimePromptResource(installed.enabled)] : [],
				themes: [],
				agents: [],
				commands: installed ? [createRuntimeCommandResource(installed.enabled)] : [],
			},
		});
	}
	if (
		session &&
		request.method === "GET" &&
		url.pathname === `/api/workspaces/${state.workspace.id}/sessions/${session.id}/history`
	) {
		state.historyRequestCount += 1;
		await pendingHistory;
		return sendJson(response, 200, {
			sessionId: session.id,
			messages: createWriteHistoryMessages(),
			status: session.status,
			model: { provider: state.model.provider, id: state.model.id },
		});
	}
	if (
		session &&
		request.method === "POST" &&
		url.pathname === `/api/workspaces/${state.workspace.id}/sessions/${session.id}/model`
	) {
		const body = JSON.parse(await readRequestBody(request));
		state.modelSelections.push(body);
		state.model = state.models.find((model) => model.provider === body.provider && model.id === body.id) ?? state.model;
		return sendJson(response, 200, { ok: true });
	}
	if (
		session &&
		request.method === "POST" &&
		url.pathname === `/api/workspaces/${state.workspace.id}/sessions/${session.id}/prompt`
	) {
		const body = JSON.parse(await readRequestBody(request));
		if (typeof body.prompt === "string") state.prompts.push(body.prompt);
		resolvePromptRequest();
		await pendingPromptResponse;
		return sendJson(response, 200, { ok: true });
	}
	return sendJson(response, 404, { error: "Not found" });
}

function createFixtureState() {
	const project = {
		id: "project-1",
		name: "Fixture Project",
		path: "/tmp/pi-agent-web-browser-e2e",
		createdAt: "2026-05-31T00:00:00.000Z",
		updatedAt: "2026-05-31T00:00:00.000Z",
	};
	return {
		project,
		workspace: {
			id: "workspace-1",
			projectId: project.id,
			name: "Fixture Workspace",
			path: project.path,
			isGit: false,
			isWorktree: false,
		},
		model: createModelSummary("gpt-5.3-codex"),
		models: [createModelSummary("gpt-5.3-codex"), createModelSummary("gpt-5.2-codex")],
		modelSelections: [],
		projects: [],
		projectCreations: [],
		sessions: [],
		sessionActions: [],
		sessionActionFailures: [],
		failNextStop: false,
		prompts: [],
		historyRequestCount: 0,
		plugins: [
			{
				id: "fixture-plugin",
				name: "Fixture Plugin",
				apiVersion: 1,
				panels: [
					{
						id: "workspace-info",
						title: "Workspace Info",
						placement: "workspace",
						trustLevel: "trusted",
						permissions: ["readWorkspace"],
						rendering: "manifest",
						description: "Shows workspace metadata.",
						links: [],
					},
				],
				actions: [
					{
						id: "summarize",
						title: "Summarize",
						placement: "session",
						trustLevel: "trusted",
						permissions: ["readSession", "runSessionPrompt"],
						prompt: "Summarize this session.",
					},
				],
				labels: [],
			},
		],
		pluginDiagnostics: [
			{
				directory: "invalid-plugin",
				manifestPath: "/tmp/pi-agent-web-browser-e2e/plugins/invalid-plugin/manifest.json",
				severity: "error",
				message: "Plugin manifest apiVersion must be 1",
			},
		],
		pluginActionBodies: [],
		pluginPanelBodies: [],
		extensionUiResponses: [],
		workbenchEvents: [
			{
				id: "artifact-event-1",
				type: "artifact",
				title: "artifact",
				detail: "create demo-artifact.html",
				createdAt: "2026-05-31T00:00:02.000Z",
				workspaceId: "workspace-1",
				sessionId: "session-1",
			},
			{
				id: "terminal-event-1",
				type: "terminal",
				title: "bash",
				detail: "npm run check",
				createdAt: "2026-05-31T00:00:03.000Z",
				workspaceId: "workspace-1",
				sessionId: "session-1",
			},
		],
		packageCatalogRequests: [],
		catalogPackages: [
			{
				name: "pi-privileged-e2e-extension",
				description: "Browser E2E privileged extension",
				types: ["extension"],
				installCommand: "pi install npm:pi-privileged-e2e-extension",
				risk: "privileged",
				riskReason: "Extensions run code inside the Pi runtime and can access runtime capabilities.",
			},
			{
				name: "pi-browser-e2e-skill",
				description: "Browser E2E package",
				types: ["skill"],
				installCommand: "pi install npm:pi-browser-e2e-skill",
				risk: "caution",
				riskReason: "Skills can alter agent behavior and require explicit trust before installation.",
			},
		],
		catalogPage2Packages: [
			{
				name: "pi-browser-e2e-prompt",
				description: "Browser E2E prompt package",
				types: ["prompt"],
				installCommand: "pi install npm:pi-browser-e2e-prompt",
				risk: "caution",
				riskReason: "Skills can alter agent behavior and require explicit trust before installation.",
			},
		],
		installedPackages: [],
		packageJobs: [createCancellablePackageJob()],
		packageCancelledJobIds: [],
		packageDetailRequests: [],
		packageInstallBodies: [],
		packageActionBodies: [],
		packageUpdateAllFailureCount: 0,
	};
}

function createCancellablePackageJob() {
	return {
		id: "package-job-cancel",
		action: "install",
		source: "npm:pi-cancellable-e2e-skill",
		scope: "project",
		workspaceId: "workspace-1",
		status: "queued",
		events: ["queued cancellable package install"],
		createdAt: "2026-05-31T00:00:02.000Z",
		updatedAt: "2026-05-31T00:00:02.000Z",
	};
}

function broadcastExtensionUiRequest(state) {
	const session = state.sessions[0];
	if (!session) throw new Error("Expected session before extension UI request");
	const event = {
		type: "extension_ui_request",
		sessionId: session.id,
		status: session.status,
		request: {
			id: "extension-request-1",
			sessionId: session.id,
			kind: "select",
			status: "pending",
			createdAt: Date.now(),
			payload: {
				title: "Choose runtime mode",
				message: "Extension needs a runtime mode.",
				options: ["fast", "safe"],
			},
		},
	};
	const frame = encodeWebSocketTextFrame(JSON.stringify(event));
	for (const socket of webSockets) socket.write(frame);
}

function createModelSummary(id) {
	return {
		provider: "openai-codex",
		id,
		name: id,
		contextWindow: 128000,
		maxTokens: 4096,
		reasoning: true,
		supportsImages: false,
		configured: true,
	};
}

function createSessionSummary(state) {
	return {
		id: "session-1",
		workspaceId: state.workspace.id,
		title: "New session",
		path: `${state.workspace.path}/session-1.jsonl`,
		status: "idle",
		model: state.model.id,
		updatedAt: "2026-05-31T00:00:01.000Z",
		archived: false,
	};
}

function createWriteHistoryMessages() {
	const content = Array.from({ length: 12 }, (_, index) => `<section>${index + 1}</section>`).join("\n");
	return [
		{
			role: "user",
			content: "Create tetris.html",
			timestamp: 1,
		},
		{
			role: "assistant",
			content: [
				{ type: "text", text: "Creating the file now." },
				{
					type: "toolCall",
					id: "write-tool-1",
					name: "write",
					arguments: {
						path: "tetris.html",
						content,
					},
				},
			],
			api: "unknown",
			provider: "openai-codex",
			model: "gpt-5.3-codex",
			usage: {
				input: 1,
				output: 1,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: 2,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			},
			stopReason: "toolUse",
			timestamp: 2,
		},
		{
			role: "toolResult",
			toolCallId: "write-tool-1",
			toolName: "write",
			content: [{ type: "text", text: "Successfully wrote 10003 bytes to tetris.html" }],
			isError: false,
			timestamp: 3,
		},
		{
			role: "assistant",
			content: [{ type: "text", text: "Created `tetris.html`." }],
			api: "unknown",
			provider: "openai-codex",
			model: "gpt-5.3-codex",
			usage: {
				input: 1,
				output: 1,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: 2,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			},
			stopReason: "stop",
			timestamp: 4,
		},
	];
}

function createPackageJob(id, action, source, scope, workspaceId) {
	return {
		id,
		action,
		source,
		scope,
		workspaceId,
		status: "queued",
		events: ["queued package install"],
		createdAt: "2026-05-31T00:00:03.000Z",
		updatedAt: "2026-05-31T00:00:03.000Z",
	};
}

function createInstalledPackage() {
	return {
		source: "npm:pi-browser-e2e-skill",
		scope: "project",
		resources: {
			extensions: ["extensions/e2e-extension/extension.ts"],
			skills: ["skills/e2e-skill/SKILL.md"],
			prompts: ["prompts/release.md"],
		},
		enabled: true,
		installedAt: "2026-05-31T00:00:04.000Z",
	};
}

function createRuntimeExtensionResource(enabled = true) {
	return {
		path: "extensions/e2e-extension/extension.ts",
		enabled,
		source: "npm:pi-browser-e2e-skill",
		scope: "project",
		origin: "package",
		baseDir: "/tmp/pi-agent-web-browser-e2e/.pi",
	};
}

function createRuntimeSkillResource(enabled = true) {
	return {
		path: "skills/e2e-skill/SKILL.md",
		enabled,
		source: "npm:pi-browser-e2e-skill",
		scope: "project",
		origin: "package",
		baseDir: "/tmp/pi-agent-web-browser-e2e/.pi",
	};
}

function createRuntimePromptResource(enabled = true) {
	return {
		path: "prompts/release.md",
		enabled,
		source: "npm:pi-browser-e2e-skill",
		scope: "project",
		origin: "package",
		baseDir: "/tmp/pi-agent-web-browser-e2e/.pi",
	};
}

function createRuntimeCommandResource(enabled = true) {
	return {
		path: "commands/audit.md",
		enabled,
		source: "npm:pi-browser-e2e-skill",
		scope: "project",
		origin: "package",
		baseDir: "/tmp/pi-agent-web-browser-e2e/.pi",
	};
}

async function readRequestBody(request) {
	const chunks = [];
	for await (const chunk of request) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
	return Buffer.concat(chunks).toString("utf8");
}

async function waitFor(predicate, description) {
	for (let attempt = 0; attempt < 50; attempt += 1) {
		if (predicate()) return;
		await new Promise((resolvePromise) => setTimeout(resolvePromise, 10));
	}
	throw new Error(`Timed out waiting for ${description}`);
}

async function assertShellVisualContract(page) {
	const metrics = await page.evaluate(() => {
		const root = document.querySelector("pi-agent-web-app")?.shadowRoot;
		if (!root) throw new Error("Expected pi-agent-web-app shadow root");
		const sessionHost = root.querySelector("pi-agent-session-host");
		if (!sessionHost) throw new Error("Expected pi-agent-session-host");
		const read = (selector) => {
			const element = root.querySelector(selector);
			if (!element) throw new Error(`Expected element ${selector}`);
			const rect = element.getBoundingClientRect();
			const style = getComputedStyle(element);
			const icon = element.querySelector(".refresh-mark");
			const iconRect = icon?.getBoundingClientRect();
			return {
				ariaHidden: element.getAttribute("aria-hidden") || "",
				ariaLabel: element.getAttribute("aria-label") || "",
				tagName: element.tagName.toLowerCase(),
				background: style.backgroundColor,
				backgroundImage: style.backgroundImage,
				borderWidth: style.borderWidth,
				boxShadow: style.boxShadow,
				beforeHeight: getComputedStyle(element, "::before").height,
				beforeWidth: getComputedStyle(element, "::before").width,
				display: style.display,
				fontSize: style.fontSize,
				height: Math.round(rect.height),
				iconHeight: iconRect ? Math.round(iconRect.height) : 0,
				iconWidth: iconRect ? Math.round(iconRect.width) : 0,
				lineHeight: style.lineHeight,
				maskImage: style.maskImage,
				paddingBottom: style.paddingBottom,
				pointerEvents: style.pointerEvents,
				scrollHeight: element.scrollHeight,
				clientHeight: element.clientHeight,
				tabIndex: element instanceof HTMLElement ? element.tabIndex : 0,
				text: element.textContent?.trim().replace(/\s+/g, " ") || "",
				width: Math.round(rect.width),
				x: Math.round(rect.x),
				y: Math.round(rect.y),
				zIndex: style.zIndex,
			};
		};
		const readSessionHost = (selector) => {
			const element = sessionHost.querySelector(selector);
			if (!element) throw new Error(`Expected session host element ${selector}`);
			const rect = element.getBoundingClientRect();
			const style = getComputedStyle(element);
			return {
				background: style.backgroundColor,
				borderWidth: style.borderWidth,
				boxShadow: style.boxShadow,
				height: Math.round(rect.height),
				radius: style.borderRadius,
				text: element.textContent?.trim() || "",
				width: Math.round(rect.width),
				x: Math.round(rect.x),
				y: Math.round(rect.y),
			};
		};
			return {
				brand: getComputedStyle(root.host).getPropertyValue("--brand").trim(),
				chatIdentity: read(".chat-identity"),
				composerPreviewActions: [...sessionHost.querySelectorAll(".composer-preview button")].map((element) => {
					const before = getComputedStyle(element, "::before");
					const style = getComputedStyle(element);
					const rect = element.getBoundingClientRect();
					return {
						background: style.backgroundColor,
						borderWidth: style.borderWidth,
						beforeHeight: before.height,
						beforeWidth: before.width,
						color: style.color,
						height: Math.round(rect.height),
						radius: style.borderRadius,
						text: element.textContent?.trim() || "",
						width: Math.round(rect.width),
						x: Math.round(rect.x),
						y: Math.round(rect.y),
					};
				}),
				composerPreview: readSessionHost(".composer-preview"),
				composerPreviewFooter: readSessionHost(".composer-preview-footer"),
				composerPreviewPlaceholder: readSessionHost(".composer-placeholder"),
				composerPreviewPills: [...sessionHost.querySelectorAll(".composer-preview-footer span")].map((element) => {
					const rect = element.getBoundingClientRect();
					const style = getComputedStyle(element);
					return {
						background: style.backgroundColor,
						borderWidth: style.borderWidth,
						height: Math.round(rect.height),
						justifyContent: style.justifyContent,
						paddingLeft: style.paddingLeft,
						radius: style.borderRadius,
						text: element.textContent?.trim() || "",
						width: Math.round(rect.width),
						x: Math.round(rect.x),
						y: Math.round(rect.y),
					};
				}),
				composerPreviewShell: readSessionHost(".composer-preview-shell"),
				emptyMark: readSessionHost(".empty-mark"),
				emptyTitle: readSessionHost(".empty h2"),
				hostBackground: getComputedStyle(root.host).backgroundColor,
				header: read(".chat > .header"),
				modelSettings: read(".chat-actions .model-settings"),
				newChat: read(".chat-actions .new-chat"),
				workbenchTrigger: read(".chat-actions .workbench-trigger"),
				resourceLinks: [...root.querySelectorAll(".sidebar-links .resource-link")].map((element) => {
				const rect = element.getBoundingClientRect();
				const label = element.querySelector("span");
				if (!label) throw new Error("Expected resource link label");
				const labelRect = label.getBoundingClientRect();
				const titleRect = label.querySelector("strong")?.getBoundingClientRect();
				const subtitleRect = label.querySelector(".muted")?.getBoundingClientRect();
				const before = getComputedStyle(element, "::before");
				return {
					iconHeight: before.height,
					iconWidth: before.width,
					height: Math.round(rect.height),
					labelHeight: Math.round(labelRect.height),
					labelX: Math.round(labelRect.x),
					subtitleHeight: subtitleRect ? Math.round(subtitleRect.height) : 0,
					text: element.textContent?.trim().replace(/\s+/g, " ") || "",
					titleHeight: titleRect ? Math.round(titleRect.height) : 0,
					width: Math.round(rect.width),
					x: Math.round(rect.x),
					y: Math.round(rect.y),
				};
			}),
			search: read(".thread-search input"),
			searchMark: read(".search-mark"),
			navStack: read(".nav-stack"),
			sectionRail: read(".nav-stack > .section"),
			sidebar: read(".sidebar"),
			sidebarLinks: read(".sidebar-links"),
			sidebarToggle: read(".sidebar > .header .sidebar-toggle"),
			sidebarToggleIcon: read(".sidebar > .header .hamburger"),
			sidebarTitle: read(".sidebar > .header h1"),
			sidebarRefresh: read(".sidebar-refresh"),
			threadEmpty: read(".thread-empty"),
			threadEmptyTitle: read(".thread-empty strong"),
		};
	});
		if (metrics.hostBackground !== "rgb(3, 3, 3)") {
			throw new Error(`Expected dark shell background rgb(3, 3, 3), got ${metrics.hostBackground}`);
		}
		if (metrics.brand !== "#8fded4") {
			throw new Error(`Expected LangChain-style teal accent #8fded4, got ${metrics.brand}`);
		}
	if (!isWithin(metrics.sidebar.width, 224, 2)) throw new Error(`Expected 224px sidebar, got ${metrics.sidebar.width}`);
	if (metrics.sidebar.scrollHeight > metrics.sidebar.clientHeight + 2) {
		throw new Error(`Sidebar overflow exceeded the Chat LangChain footer tolerance ${JSON.stringify(metrics.sidebar)}`);
	}
	if (!isWithin(metrics.header.height, 64, 2)) throw new Error(`Expected 64px topbar, got ${metrics.header.height}`);
	if (
		metrics.chatIdentity.display !== "grid" ||
		!metrics.chatIdentity.text.includes("Pi Agent Web") ||
		metrics.chatIdentity.text.includes("Pi Pi Agent Web") ||
		!isWithin(metrics.chatIdentity.x, 248, 2) ||
		!isWithin(metrics.chatIdentity.y, 16, 2) ||
		!isWithin(metrics.chatIdentity.width, 200, 2) ||
		!isWithin(metrics.chatIdentity.height, 32, 2)
	) {
		throw new Error(`Unexpected open-sidebar topbar brand metrics ${JSON.stringify(metrics.chatIdentity)}`);
	}
		if (
			!isWithin(metrics.workbenchTrigger.x, 1163, 1) ||
			!isWithin(metrics.workbenchTrigger.y, 16, 2) ||
			!isWithin(metrics.workbenchTrigger.width, 36, 2) ||
			!isWithin(metrics.workbenchTrigger.height, 32, 2) ||
			metrics.workbenchTrigger.borderWidth !== "0px"
		) {
			throw new Error(`Unexpected Workbench trigger metrics ${JSON.stringify(metrics.workbenchTrigger)}`);
		}
		if (
			!isWithin(metrics.modelSettings.x, 1211, 1) ||
			!isWithin(metrics.modelSettings.y, 13, 2) ||
			!isWithin(metrics.modelSettings.width, 71, 2) ||
			!isWithin(metrics.modelSettings.height, 38, 2)
		) {
			throw new Error(`Unexpected Models pill metrics ${JSON.stringify(metrics.modelSettings)}`);
		}
		if (
		!isWithin(metrics.newChat.x, 1294, 1) ||
		!isWithin(metrics.newChat.y, 13, 2) ||
		!isWithin(metrics.newChat.width, 122, 2) ||
		!isWithin(metrics.newChat.height, 38, 2) ||
		metrics.newChat.backgroundImage !== "none" ||
		metrics.newChat.beforeWidth !== "16px" ||
		metrics.newChat.beforeHeight !== "16px"
	) {
		throw new Error(`Unexpected New Chat metrics ${JSON.stringify(metrics.newChat)}`);
	}
	if (
		!isWithin(metrics.sidebarTitle.x, 149, 2) ||
		!isWithin(metrics.sidebarTitle.y, 23, 2) ||
		!isWithin(metrics.sidebarTitle.width, 62, 2) ||
		!isWithin(metrics.sidebarTitle.height, 16, 2) ||
		metrics.sidebarTitle.text !== "Threads" ||
		metrics.sidebarTitle.fontSize !== "12px" ||
		metrics.sidebarTitle.lineHeight !== "16px"
	) {
		throw new Error(`Unexpected sidebar title metrics ${JSON.stringify(metrics.sidebarTitle)}`);
	}
	if (
		!isWithin(metrics.sidebarToggle.x, 12, 2) ||
		!isWithin(metrics.sidebarToggle.y, 13, 2) ||
		!isWithin(metrics.sidebarToggle.width, 36, 2) ||
		!isWithin(metrics.sidebarToggle.height, 36, 2) ||
		metrics.sidebarToggle.borderWidth !== "0px"
	) {
		throw new Error(`Unexpected sidebar toggle metrics ${JSON.stringify(metrics.sidebarToggle)}`);
	}
	if (
		!isWithin(metrics.sidebarToggleIcon.x, 22, 2) ||
		!isWithin(metrics.sidebarToggleIcon.y, 23, 2) ||
		!isWithin(metrics.sidebarToggleIcon.width, 16, 2) ||
		!isWithin(metrics.sidebarToggleIcon.height, 16, 2)
	) {
		throw new Error(`Unexpected sidebar toggle icon metrics ${JSON.stringify(metrics.sidebarToggleIcon)}`);
	}
	if (
		!isWithin(metrics.sidebarRefresh.x, 54, 2) ||
			!isWithin(metrics.sidebarRefresh.y, 16, 2) ||
			!isWithin(metrics.sidebarRefresh.width, 32, 2) ||
			metrics.sidebarRefresh.borderWidth !== "0px" ||
			metrics.sidebarRefresh.pointerEvents !== "none" ||
			metrics.sidebarRefresh.tagName !== "button" ||
			metrics.sidebarRefresh.ariaHidden !== "" ||
			metrics.sidebarRefresh.ariaLabel === "" ||
			metrics.sidebarRefresh.tabIndex !== 0 ||
			metrics.sidebarRefresh.text !== "" ||
			!isWithin(metrics.sidebarRefresh.iconWidth, 15, 2) ||
			!isWithin(metrics.sidebarRefresh.iconHeight, 15, 2)
		) {
		throw new Error(`Unexpected sidebar refresh metrics ${JSON.stringify(metrics.sidebarRefresh)}`);
	}
	const resourceLinkYs = metrics.resourceLinks.map((link) => link.y);
	const resourceLinkIconSizes = metrics.resourceLinks.map((link) => `${link.iconWidth}/${link.iconHeight}`);
	const resourceLinkTexts = metrics.resourceLinks.map((link) => link.text);
	const expectedResourceLinkYs = [852, 895, 939];
	const expectedResourceLinkTexts = [
		"Package CatalogExtensions & Skills",
		"Action PaletteCommands & Tools",
		"DocumentationPi Docs",
	];
	if (
			!isWithin(metrics.sidebarLinks.height, 139, 2) ||
			metrics.sidebarLinks.scrollHeight > metrics.sidebarLinks.clientHeight ||
			metrics.resourceLinks.length !== 3 ||
			metrics.resourceLinks.some((link) => !isWithin(link.width, 223, 2) || !isWithin(link.height, 44, 2)) ||
			metrics.resourceLinks.some((link) => !isWithin(link.labelX, 48, 2) || !isWithin(link.labelHeight, 28, 2)) ||
			metrics.resourceLinks.some((link) => !isWithin(link.titleHeight, 15, 2) || !isWithin(link.subtitleHeight, 13, 2)) ||
			resourceLinkTexts.some((text, index) => text !== expectedResourceLinkTexts[index]) ||
			resourceLinkIconSizes.join(",") !== "24px/24px,12px/12px,12px/12px" ||
			resourceLinkYs.some((y, index) => !isWithin(y, expectedResourceLinkYs[index], 2)) ||
		metrics.resourceLinks.some((link) => /^[RPAD]\s/.test(link.text))
	) {
		throw new Error(`Unexpected sidebar footer metrics ${JSON.stringify(metrics.resourceLinks)}`);
	}
	const searchInsetX = metrics.search.x - metrics.sidebar.x;
	const searchInsetY = metrics.search.y - metrics.sidebar.y;
	if (!isWithin(searchInsetX, 12, 2) || !isWithin(searchInsetY, 72, 2) || !isWithin(metrics.search.width, 199, 2) || !isWithin(metrics.search.height, 40, 2)) {
		throw new Error(`Unexpected search metrics ${JSON.stringify(metrics.search)}`);
	}
	if (!isWithin(metrics.searchMark.x, 24, 2) || !isWithin(metrics.searchMark.y, 84, 2) || !isWithin(metrics.searchMark.width, 16, 2) || !isWithin(metrics.searchMark.height, 16, 2)) {
		throw new Error(`Unexpected search icon metrics ${JSON.stringify(metrics.searchMark)}`);
	}
	if (!isWithin(metrics.sectionRail.x, 12, 2) || !isWithin(metrics.sectionRail.width, 199, 2)) {
		throw new Error(`Unexpected sidebar section rail metrics ${JSON.stringify(metrics.sectionRail)}`);
	}
	if (!metrics.navStack.boxShadow.includes("0px 1px 0px")) {
		throw new Error(`Sidebar nav should paint over the footer boundary seam ${JSON.stringify(metrics.navStack)}`);
	}
	if (metrics.navStack.paddingBottom !== "58px" || metrics.navStack.maskImage === "none") {
		throw new Error(`Sidebar nav must keep a bottom fade buffer above the footer ${JSON.stringify(metrics.navStack)}`);
	}
	if (metrics.navStack.y + metrics.navStack.height > metrics.sidebarLinks.y + 1) {
		throw new Error(`Sidebar nav scroll region must end before the fixed footer ${JSON.stringify(metrics.navStack)}/${JSON.stringify(metrics.sidebarLinks)}`);
	}
	if (metrics.sidebarLinks.zIndex !== "1" || metrics.sidebarLinks.background !== "rgb(5, 5, 5)") {
		throw new Error(`Sidebar footer must stay opaque above the thread rail ${JSON.stringify(metrics.sidebarLinks)}`);
	}
	if (
		!isWithin(metrics.threadEmpty.x, 12, 2) ||
		!isWithin(metrics.threadEmpty.width, 199, 2) ||
		!isWithin(metrics.threadEmpty.height, 120, 2) ||
		metrics.threadEmpty.borderWidth !== "0px" ||
		!metrics.threadEmpty.text.includes("Start chatting to see your threads here!")
	) {
		throw new Error(`Unexpected sidebar empty thread rail metrics ${JSON.stringify(metrics.threadEmpty)}`);
	}
	if (
		!isWithin(metrics.threadEmptyTitle.x, 36, 2) ||
		!isWithin(metrics.threadEmptyTitle.y - metrics.threadEmpty.y, 31, 2) ||
		!isWithin(metrics.threadEmptyTitle.height, 20, 2)
	) {
		throw new Error(`Unexpected sidebar empty thread title metrics ${JSON.stringify(metrics.threadEmptyTitle)}`);
	}
	if (
		!isWithin(metrics.emptyMark.x, 798, 1) ||
		!isWithin(metrics.emptyMark.y, 341, 2) ||
		!isWithin(metrics.emptyMark.width, 68, 2) ||
		!isWithin(metrics.emptyMark.height, 68, 2)
	) {
		throw new Error(`Unexpected empty mark metrics ${JSON.stringify(metrics.emptyMark)}`);
	}
	if (
		!isWithin(metrics.emptyTitle.x, 448, 1) ||
		!isWithin(metrics.emptyTitle.y, 433, 2) ||
		!isWithin(metrics.emptyTitle.width, 768, 2) ||
		!isWithin(metrics.emptyTitle.height, 40, 2) ||
		metrics.emptyTitle.text !== "What can I help with?"
	) {
		throw new Error(`Unexpected empty title metrics ${JSON.stringify(metrics.emptyTitle)}`);
	}
	if (
		!isWithin(metrics.composerPreviewShell.x, 448, 1) ||
		!isWithin(metrics.composerPreviewShell.y, 505, 6) ||
		!isWithin(metrics.composerPreviewShell.width, 768, 2) ||
		!isWithin(metrics.composerPreviewShell.height, 120, 2)
	) {
		throw new Error(`Unexpected composer preview shell metrics ${JSON.stringify(metrics.composerPreviewShell)}`);
	}
	if (
		!isWithin(metrics.composerPreview.x, 448, 1) ||
		!isWithin(metrics.composerPreview.y, 505, 6) ||
		!isWithin(metrics.composerPreview.width, 768, 2) ||
		!isWithin(metrics.composerPreview.height, 76, 2) ||
		metrics.composerPreview.borderWidth !== "2px" ||
		metrics.composerPreview.background !== "rgb(6, 6, 6)" ||
		metrics.composerPreview.radius !== "16px" ||
		metrics.composerPreview.boxShadow.includes("54px")
	) {
		throw new Error(`Unexpected composer preview metrics ${JSON.stringify(metrics.composerPreview)}`);
	}
	if (
		metrics.composerPreviewActions.length !== 2 ||
		metrics.composerPreviewActions.some((action) => !isWithin(action.width, 40, 2) || !isWithin(action.height, 40, 2) || action.text !== "") ||
		!isWithin(metrics.composerPreviewActions[0]?.x, 466, 2) ||
		!isWithin(metrics.composerPreviewActions[0]?.y, 525, 2) ||
		!isWithin(metrics.composerPreviewActions[1]?.x, 1158, 2) ||
		!isWithin(metrics.composerPreviewActions[1]?.y, 525, 2) ||
		metrics.composerPreviewActions.some((action) => action.borderWidth !== "0px" || action.radius !== "999px") ||
		metrics.composerPreviewActions.some((action) => !action.background.includes("/ 0.13)")) ||
		metrics.composerPreviewActions[0]?.beforeWidth !== "14px" ||
		metrics.composerPreviewActions[1]?.beforeWidth !== "16px"
	) {
		throw new Error(`Unexpected empty composer action metrics ${JSON.stringify(metrics.composerPreviewActions)}`);
	}
	if (
		!isWithin(metrics.composerPreviewPlaceholder.x, 514, 2) ||
		!isWithin(metrics.composerPreviewPlaceholder.y, 519, 2) ||
		!isWithin(metrics.composerPreviewPlaceholder.width, 636, 2) ||
		!isWithin(metrics.composerPreviewPlaceholder.height, 48, 2) ||
		metrics.composerPreviewPlaceholder.text !== ""
	) {
		throw new Error(`Expected empty composer preview placeholder to stay blank like Chat LangChain, got ${JSON.stringify(metrics.composerPreviewPlaceholder)}`);
	}
	if (
		!isWithin(metrics.composerPreviewFooter.x, 448, 1) ||
		!isWithin(metrics.composerPreviewFooter.y, 587, 6) ||
		!isWithin(metrics.composerPreviewFooter.width, 768, 2) ||
		!isWithin(metrics.composerPreviewFooter.height, 36, 2)
	) {
		throw new Error(`Unexpected empty composer footer metrics ${JSON.stringify(metrics.composerPreviewFooter)}`);
	}
	if (
		metrics.composerPreviewPills.length !== 1 ||
		metrics.composerPreviewPills[0]?.text !== "gpt-5.3-codex" ||
		!isWithin(metrics.composerPreviewPills[0]?.x, 456, 2) ||
		!isWithin(metrics.composerPreviewPills[0]?.y, 589, 2) ||
		!isWithin(metrics.composerPreviewPills[0]?.width, 168, 2) ||
		!isWithin(metrics.composerPreviewPills[0]?.height, 36, 2) ||
		metrics.composerPreviewPills[0]?.borderWidth !== "0px" ||
		metrics.composerPreviewPills[0]?.radius !== "6px" ||
		metrics.composerPreviewPills[0]?.justifyContent !== "flex-start" ||
		metrics.composerPreviewPills[0]?.paddingLeft !== "8px" ||
		metrics.composerPreviewPills[0]?.background !== "rgba(0, 0, 0, 0)"
	) {
		throw new Error(`Unexpected empty composer footer pill metrics ${JSON.stringify(metrics.composerPreviewPills)}`);
	}
}

async function assertMobileSidebarVisualContract(browser, port) {
	const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
	try {
		await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "domcontentloaded" });
		await page.evaluate(() => {
			window.localStorage.setItem("pi-agent-web:sidebar-collapsed", "false");
			window.localStorage.removeItem("pi-agent-web:mobile-sidebar-open");
		});
		await page.setViewportSize({ width: 1440, height: 982 });
		await page.reload({ waitUntil: "domcontentloaded" });
		await page.locator("pi-agent-web-app").waitFor({ timeout: 5_000 });
		await page.setViewportSize({ width: 390, height: 844 });
		await page.waitForFunction(() => {
			const root = document.querySelector("pi-agent-web-app")?.shadowRoot;
			const sidebar = root?.querySelector(".sidebar");
			return sidebar ? getComputedStyle(sidebar).display === "none" : false;
		});
		const defaultMetrics = await readMobileSidebarMetrics(page);
		if (defaultMetrics.sidebar.display !== "none" || !defaultMetrics.showToggle) {
			throw new Error(`Expected mobile default sidebar to stay collapsed like Chat LangChain, got ${JSON.stringify(defaultMetrics)}`);
		}
		const emptyMetrics = await readMobileEmptyMetrics(page);
		if (
			!isWithin(emptyMetrics.empty.x, 12, 2) ||
			!isWithin(emptyMetrics.empty.y, 282, 2) ||
			!isWithin(emptyMetrics.empty.width, 366, 2) ||
			!isWithin(emptyMetrics.emptyMark.x, 161, 2) ||
			!isWithin(emptyMetrics.emptyMark.y, 282, 2) ||
			!isWithin(emptyMetrics.emptyMark.width, 68, 2) ||
			!isWithin(emptyMetrics.emptyMark.height, 68, 2) ||
			!isWithin(emptyMetrics.emptyTitle.x, 12, 2) ||
			!isWithin(emptyMetrics.emptyTitle.y, 374, 2) ||
			!isWithin(emptyMetrics.emptyTitle.width, 366, 2) ||
			!isWithin(emptyMetrics.emptyTitle.height, 32, 2) ||
			emptyMetrics.emptyTitle.text !== "What can I help with?" ||
			!isWithin(emptyMetrics.composerPreviewShell.x, 12, 2) ||
			!isWithin(emptyMetrics.composerPreviewShell.y, 438, 2) ||
			!isWithin(emptyMetrics.composerPreviewShell.width, 366, 2) ||
			!isWithin(emptyMetrics.composerPreviewShell.height, 148, 2) ||
				!isWithin(emptyMetrics.composerPreview.x, 12, 2) ||
					!isWithin(emptyMetrics.composerPreview.y, 438, 2) ||
					!isWithin(emptyMetrics.composerPreview.width, 366, 2) ||
					!isWithin(emptyMetrics.composerPreview.height, 100, 2) ||
					emptyMetrics.composerPreview.borderWidth !== "2px" ||
					emptyMetrics.composerPreview.background !== "rgb(6, 6, 6)" ||
					emptyMetrics.composerPreview.radius !== "16px"
				) {
				throw new Error(`Unexpected mobile empty state metrics ${JSON.stringify(emptyMetrics)}`);
			}
			if (
				!isWithin(emptyMetrics.composerPreviewPlaceholder.x, 78, 2) ||
				!isWithin(emptyMetrics.composerPreviewPlaceholder.y, 460, 2) ||
				!isWithin(emptyMetrics.composerPreviewPlaceholder.width, 234, 2) ||
				!isWithin(emptyMetrics.composerPreviewPlaceholder.height, 48, 2)
				) {
					throw new Error(`Unexpected mobile empty composer placeholder metrics ${JSON.stringify(emptyMetrics.composerPreviewPlaceholder)}`);
				}
				if (
					!isWithin(emptyMetrics.composerPreviewFooter.x, 12, 2) ||
					!isWithin(emptyMetrics.composerPreviewFooter.y, 546, 2) ||
					!isWithin(emptyMetrics.composerPreviewFooter.width, 366, 2) ||
					!isWithin(emptyMetrics.composerPreviewFooter.height, 36, 2)
				) {
					throw new Error(`Unexpected mobile empty composer footer metrics ${JSON.stringify(emptyMetrics.composerPreviewFooter)}`);
				}
				if (
					emptyMetrics.composerPreviewActions.length !== 2 ||
					emptyMetrics.composerPreviewActions.some((action) => !isWithin(action.width, 40, 2) || !isWithin(action.height, 40, 2)) ||
					!isWithin(emptyMetrics.composerPreviewActions[0]?.x, 30, 2) ||
					!isWithin(emptyMetrics.composerPreviewActions[0]?.y, 486, 2) ||
					!isWithin(emptyMetrics.composerPreviewActions[1]?.x, 320, 2) ||
					!isWithin(emptyMetrics.composerPreviewActions[1]?.y, 486, 2) ||
					emptyMetrics.composerPreviewActions.some((action) => action.borderWidth !== "0px" || action.radius !== "999px") ||
					emptyMetrics.composerPreviewActions.some((action) => !action.background.includes("/ 0.13)")) ||
					emptyMetrics.composerPreviewActions[0]?.beforeWidth !== "14px" ||
					emptyMetrics.composerPreviewActions[1]?.beforeWidth !== "16px"
				) {
				throw new Error(`Unexpected mobile empty composer action metrics ${JSON.stringify(emptyMetrics.composerPreviewActions)}`);
			}
			if (
				emptyMetrics.composerPreviewPills.length !== 1 ||
				emptyMetrics.composerPreviewPills[0]?.text !== "gpt-5.3-codex" ||
				!isWithin(emptyMetrics.composerPreviewPills[0]?.x, 20, 2) ||
				!isWithin(emptyMetrics.composerPreviewPills[0]?.y, 546, 2) ||
				!isWithin(emptyMetrics.composerPreviewPills[0]?.width, 168, 2) ||
				!isWithin(emptyMetrics.composerPreviewPills[0]?.height, 36, 2) ||
				emptyMetrics.composerPreviewPills[0]?.borderWidth !== "0px" ||
				emptyMetrics.composerPreviewPills[0]?.radius !== "6px" ||
				emptyMetrics.composerPreviewPills[0]?.justifyContent !== "flex-start" ||
				emptyMetrics.composerPreviewPills[0]?.paddingLeft !== "8px" ||
				emptyMetrics.composerPreviewPills[0]?.background !== "rgba(0, 0, 0, 0)"
			) {
				throw new Error(`Unexpected mobile empty composer footer pill metrics ${JSON.stringify(emptyMetrics.composerPreviewPills)}`);
			}
		await page.evaluate(() => window.localStorage.setItem("pi-agent-web:mobile-sidebar-open", "true"));
		await page.reload({ waitUntil: "domcontentloaded" });
		await page.getByPlaceholder("/path/to/project").waitFor({ timeout: 5_000 });
		const openMetrics = await readMobileSidebarMetrics(page);
		if (openMetrics.sidebar.display !== "flex" || openMetrics.sidebar.position !== "fixed") {
			throw new Error(`Expected mobile sidebar overlay, got ${JSON.stringify(openMetrics.sidebar)}`);
		}
		if (!isWithin(openMetrics.sidebar.width, 224, 1) || !isWithin(openMetrics.sidebar.height, 844, 2)) {
			throw new Error(`Unexpected mobile sidebar size ${JSON.stringify(openMetrics.sidebar)}`);
		}
		const hideToggleInsetX = openMetrics.hideToggle.x - openMetrics.sidebar.x;
		const hideToggleInsetY = openMetrics.hideToggle.y - openMetrics.sidebar.y;
		if (hideToggleInsetX !== 12 || hideToggleInsetY !== 13 || !isWithin(openMetrics.hideToggle.width, 36, 2)) {
			throw new Error(`Unexpected mobile hide toggle metrics ${JSON.stringify(openMetrics.hideToggle)}`);
		}
		await page.evaluate(() => window.localStorage.setItem("pi-agent-web:mobile-sidebar-open", "false"));
		await page.reload({ waitUntil: "domcontentloaded" });
		await page.locator("pi-agent-web-app").waitFor({ timeout: 5_000 });
		const collapsedMetrics = await readMobileSidebarMetrics(page);
		if (collapsedMetrics.sidebar.display !== "none") {
			throw new Error(`Expected collapsed mobile sidebar hidden, got ${JSON.stringify(collapsedMetrics.sidebar)}`);
		}
		if (!collapsedMetrics.showToggle) {
			throw new Error(`Expected mobile show toggle, got ${JSON.stringify(collapsedMetrics)}`);
		}
		const showToggleInsetX = collapsedMetrics.showToggle.x - collapsedMetrics.header.x;
		const showToggleInsetY = collapsedMetrics.showToggle.y - collapsedMetrics.header.y;
		if (
			showToggleInsetX !== 16 ||
			showToggleInsetY !== 16 ||
			!isWithin(collapsedMetrics.showToggle.width, 36, 2) ||
			!isWithin(collapsedMetrics.showToggle.height, 32, 2) ||
			collapsedMetrics.showToggle.opacity !== "0"
		) {
			throw new Error(`Unexpected mobile show toggle metrics ${JSON.stringify(collapsedMetrics.showToggle)}`);
		}
		if (
			!isWithin(collapsedMetrics.identity.x, 16, 2) ||
			!isWithin(collapsedMetrics.identity.y, 16, 2) ||
			!isWithin(collapsedMetrics.identity.width, 200, 2) ||
			!isWithin(collapsedMetrics.identity.height, 32, 2) ||
			collapsedMetrics.identity.text !== "π Pi Agent Web"
		) {
			throw new Error(`Unexpected mobile collapsed brand metrics ${JSON.stringify(collapsedMetrics.identity)}`);
		}
		if (collapsedMetrics.mobileMainMark.display !== "grid" || collapsedMetrics.mobileMainTitle.display !== "grid") {
			throw new Error(`Expected mobile collapsed header to show the product brand like Chat LangChain, got ${JSON.stringify(collapsedMetrics)}`);
		}
		if (!isWithin(collapsedMetrics.header.width, 390, 2) || !isWithin(collapsedMetrics.actions.width, 90, 2) || !isWithin(collapsedMetrics.actions.x, 284, 2)) {
			throw new Error(`Unexpected mobile collapsed topbar action rail metrics ${JSON.stringify(collapsedMetrics)}`);
		}
		if (collapsedMetrics.mobileModelSettings.display !== "none") {
			throw new Error(`Expected mobile to hide the Models pill like Chat LangChain, got ${JSON.stringify(collapsedMetrics.mobileModelSettings)}`);
		}
		if (
			!isWithin(collapsedMetrics.mobileNewChat.x, 332, 2) ||
			!isWithin(collapsedMetrics.mobileNewChat.y, 15, 2) ||
			!isWithin(collapsedMetrics.mobileNewChat.width, 42, 2) ||
			!isWithin(collapsedMetrics.mobileNewChat.height, 34, 2)
		) {
			throw new Error(`Unexpected mobile New Chat icon metrics ${JSON.stringify(collapsedMetrics.mobileNewChat)}`);
		}
	} finally {
		await page.close();
	}
}

async function assertDesktopCollapsedShellVisualContract(page) {
	await page.evaluate(() => window.localStorage.setItem("pi-agent-web:sidebar-collapsed", "true"));
	await page.reload({ waitUntil: "domcontentloaded" });
	await page.locator("pi-agent-web-app").waitFor({ timeout: 5_000 });
	const metrics = await page.evaluate(() => {
		const root = document.querySelector("pi-agent-web-app")?.shadowRoot;
		if (!root) throw new Error("Expected pi-agent-web-app shadow root");
		const read = (selector) => {
			const element = root.querySelector(selector);
			if (!element) throw new Error(`Expected element ${selector}`);
			const rect = element.getBoundingClientRect();
			const style = getComputedStyle(element);
			return {
				ariaExpanded: element.getAttribute("aria-expanded"),
				ariaLabel: element.getAttribute("aria-label"),
				display: style.display,
				height: Math.round(rect.height),
				width: Math.round(rect.width),
				x: Math.round(rect.x),
				y: Math.round(rect.y),
			};
		};
		return {
			chat: read(".chat"),
			chatIdentity: read(".chat-identity.sidebar-hidden"),
			header: read(".chat > .header"),
			sidebar: read(".sidebar"),
			sidebarToggle: read(".sidebar .sidebar-toggle"),
			threadSearch: getComputedStyle(root.querySelector(".thread-search")).display,
		};
	});
	if (metrics.sidebar.display !== "flex" || !isWithin(metrics.sidebar.width, 64, 2) || !isWithin(metrics.sidebar.height, 982, 2)) {
		throw new Error(`Expected desktop collapsed mini sidebar rail, got ${JSON.stringify(metrics.sidebar)}`);
	}
	if (!isWithin(metrics.sidebarToggle.x, 14, 2) || !isWithin(metrics.sidebarToggle.y, 13, 2) || !isWithin(metrics.sidebarToggle.width, 36, 2)) {
		throw new Error(`Unexpected desktop collapsed sidebar toggle metrics ${JSON.stringify(metrics.sidebarToggle)}`);
	}
	if (metrics.sidebarToggle.ariaLabel !== "Show sidebar" || metrics.sidebarToggle.ariaExpanded !== "false") {
		throw new Error(`Expected collapsed desktop sidebar toggle to expose show semantics, got ${JSON.stringify(metrics.sidebarToggle)}`);
	}
	if (!isWithin(metrics.chat.x, 64, 2) || !isWithin(metrics.chat.width, 1376, 2) || !isWithin(metrics.header.height, 64, 2)) {
		throw new Error(`Unexpected desktop collapsed chat metrics ${JSON.stringify(metrics.chat)}/${JSON.stringify(metrics.header)}`);
	}
	if (metrics.chatIdentity.display !== "none" || metrics.threadSearch !== "none") {
		throw new Error(`Expected collapsed desktop shell to hide expanded sidebar/main identity, got ${JSON.stringify(metrics)}`);
	}
	await page.evaluate(() => window.localStorage.setItem("pi-agent-web:sidebar-collapsed", "false"));
	await page.reload({ waitUntil: "domcontentloaded" });
	await page.getByPlaceholder("/path/to/project").waitFor({ timeout: 5_000 });
}

async function assertActiveChatVisualContract(page) {
	const metrics = await page.evaluate(() => {
		const root = document.querySelector("pi-agent-web-app")?.shadowRoot;
		if (!root) throw new Error("Expected pi-agent-web-app shadow root");
		const sessionHost = root.querySelector("pi-agent-session-host");
		if (!sessionHost) throw new Error("Expected pi-agent-session-host");
			const readElement = (element, description) => {
				if (!element) throw new Error(`Expected session host element ${description}`);
				const rect = element.getBoundingClientRect();
				const style = getComputedStyle(element);
				return {
					background: style.backgroundColor,
					boxShadow: style.boxShadow,
					borderWidth: style.borderWidth,
					bottom: style.bottom,
					display: style.display,
					height: Math.round(rect.height),
					left: style.left,
					position: style.position,
					radius: style.borderRadius,
					right: style.right,
					width: Math.round(rect.width),
					x: Math.round(rect.x),
					y: Math.round(rect.y),
				};
			};
			const readSessionHost = (selector) => readElement(sessionHost.querySelector(selector), selector);
			const sendButtons = [...sessionHost.querySelectorAll('message-editor button[class~="w-8"]')];
			const textarea = sessionHost.querySelector("message-editor textarea");
			if (!textarea) throw new Error("Expected active composer textarea");
			const textareaStyle = getComputedStyle(textarea);
			const assistantUsageRows = [
				...sessionHost.querySelectorAll("assistant-message > div > .px-4.mt-2.text-xs.text-muted-foreground"),
			].map((element) => getComputedStyle(element).display);
			return {
				agentHost: readSessionHost(".agent-host"),
				assistantUsageRows,
				composerShell: readSessionHost('pi-chat-panel [class~="max-w-3xl"][class~="mx-auto"][class~="px-2"]'),
				editor: readSessionHost("message-editor"),
				editorCard: readSessionHost("message-editor > .bg-card"),
				editorText: sessionHost.querySelector("message-editor")?.textContent?.trim().replace(/\s+/g, " ") || "",
				firstMessageContent: readSessionHost('pi-chat-panel [class~="max-w-3xl"][class~="mx-auto"][class~="p-4"] > *:first-child'),
				messageShell: readSessionHost('pi-chat-panel [class~="max-w-3xl"][class~="mx-auto"][class~="p-4"]'),
				modelButton: readSessionHost('message-editor button[class~="h-8"][class~="text-xs"]'),
				sendButton: readElement(sendButtons.at(-1), 'message-editor last button[class~="w-8"]'),
				textareaPaddingLeft: textareaStyle.paddingLeft,
				textareaPaddingRight: textareaStyle.paddingRight,
				toolbar: readSessionHost("message-editor > .bg-card > .px-2.pb-2.flex.items-center.justify-between"),
				usage: readSessionHost('pi-chat-panel [class~="text-xs"][class~="text-muted-foreground"][class~="h-5"]'),
			};
	});
	if (!isWithin(metrics.messageShell.width, 768, 2) || !isWithin(metrics.messageShell.x, 448, 2)) {
		throw new Error(`Expected centered 768px active message shell, got ${JSON.stringify(metrics.messageShell)}`);
	}
	if (metrics.agentHost.background !== "rgb(3, 3, 3)") {
		throw new Error(`Expected active chat host to keep the Chat LangChain flat dark plane, got ${JSON.stringify(metrics.agentHost)}`);
	}
	if (metrics.firstMessageContent.x !== metrics.messageShell.x || !isWithin(metrics.firstMessageContent.width, 768, 2)) {
		throw new Error(`Expected active message content to align with the 768px shell, got ${JSON.stringify(metrics.firstMessageContent)}/${JSON.stringify(metrics.messageShell)}`);
	}
	if (!isWithin(metrics.composerShell.width, 768, 2) || !isWithin(metrics.composerShell.height, 120, 2)) {
		throw new Error(`Expected active composer shell to keep the Chat LangChain input plus footer group, got ${JSON.stringify(metrics.composerShell)}`);
	}
	if (!isWithin(metrics.editor.height, 120, 2) || !isWithin(metrics.editorCard.height, 76, 2) || !isWithin(metrics.editorCard.width, 768, 2)) {
		throw new Error(`Expected active message editor to expose a 76px input row plus footer controls, got ${JSON.stringify(metrics.editor)}/${JSON.stringify(metrics.editorCard)}`);
	}
	if (metrics.editorCard.borderWidth !== "1px") {
		throw new Error(`Expected lightweight 1px active composer border, got ${JSON.stringify(metrics.editorCard)}`);
	}
	if (metrics.editorCard.boxShadow.includes("54px")) {
		throw new Error(`Expected restrained active composer shadow, got ${JSON.stringify(metrics.editorCard)}`);
	}
	if (metrics.editorCard.x !== metrics.composerShell.x) {
		throw new Error(`Expected visible composer card to align with wrapper, got ${JSON.stringify(metrics.editorCard)}/${JSON.stringify(metrics.composerShell)}`);
	}
	if (
		!isWithin(metrics.modelButton.height, 36, 2) ||
		metrics.modelButton.borderWidth !== "0px" ||
		metrics.modelButton.radius !== "6px"
	) {
		throw new Error(`Expected Chat LangChain-style transparent 36px model composer control, got ${JSON.stringify(metrics.modelButton)}`);
	}
	if (metrics.editorText.includes("Off")) {
		throw new Error(`Expected active composer to hide the thinking selector like Chat LangChain, got ${JSON.stringify(metrics.editorText)}`);
	}
	if (!isWithin(metrics.sendButton.width, 40, 2) || !isWithin(metrics.sendButton.height, 40, 2) || metrics.sendButton.radius !== "999px") {
		throw new Error(`Expected circular 40px send affordance, got ${JSON.stringify(metrics.sendButton)}`);
	}
	if (metrics.modelButton.x !== metrics.toolbar.x || metrics.sendButton.x + metrics.sendButton.width !== metrics.toolbar.x + metrics.toolbar.width) {
		throw new Error(`Expected active composer controls to split model left and send right, got ${JSON.stringify(metrics.modelButton)}/${JSON.stringify(metrics.sendButton)}/${JSON.stringify(metrics.toolbar)}`);
	}
	if (metrics.modelButton.y <= metrics.editorCard.y + metrics.editorCard.height || metrics.sendButton.y <= metrics.editorCard.y + metrics.editorCard.height) {
		throw new Error(`Expected active composer controls to sit below the input border, got ${JSON.stringify(metrics.modelButton)}/${JSON.stringify(metrics.sendButton)}/${JSON.stringify(metrics.editorCard)}`);
	}
	if (metrics.textareaPaddingLeft !== "58px" || metrics.textareaPaddingRight !== "58px") {
		throw new Error(`Expected active composer textarea to keep balanced Chat LangChain padding, got ${metrics.textareaPaddingLeft}/${metrics.textareaPaddingRight}`);
	}
	if (metrics.toolbar.left !== "16px" || metrics.toolbar.right !== "16px" || metrics.toolbar.bottom !== "-46px") {
		throw new Error(`Expected composer controls to keep the Chat LangChain inset, got ${JSON.stringify(metrics.toolbar)}`);
	}
	if (metrics.usage.display !== "none") {
		throw new Error(`Expected main chat to hide usage telemetry like Chat LangChain, got ${JSON.stringify(metrics.usage)}`);
	}
	if (metrics.assistantUsageRows.length === 0 || metrics.assistantUsageRows.some((display) => display !== "none")) {
		throw new Error(`Expected assistant message usage rows to stay hidden from the main chat, got ${JSON.stringify(metrics.assistantUsageRows)}`);
	}
}

async function assertMobileActiveChatVisualContract(page) {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.waitForFunction(() => {
		const root = document.querySelector("pi-agent-web-app")?.shadowRoot;
		const sessionHost = root?.querySelector("pi-agent-session-host");
		const composerShell = sessionHost?.querySelector('pi-chat-panel [class~="max-w-3xl"][class~="mx-auto"][class~="px-2"]');
		if (!composerShell) return false;
		const rect = composerShell.getBoundingClientRect();
		return Math.round(rect.x) === 12 && Math.round(rect.width) === 366;
	});
	const metrics = await page.evaluate(() => {
		const root = document.querySelector("pi-agent-web-app")?.shadowRoot;
		if (!root) throw new Error("Expected pi-agent-web-app shadow root");
		const sessionHost = root.querySelector("pi-agent-session-host");
		if (!sessionHost) throw new Error("Expected pi-agent-session-host");
		const readElement = (element, description) => {
			if (!element) throw new Error(`Expected mobile active chat element ${description}`);
			const rect = element.getBoundingClientRect();
			return {
				height: Math.round(rect.height),
				width: Math.round(rect.width),
				x: Math.round(rect.x),
				y: Math.round(rect.y),
			};
		};
		const read = (selector) => readElement(sessionHost.querySelector(selector), selector);
		const sendButtons = [...sessionHost.querySelectorAll('message-editor button[class~="w-8"]')];
		return {
			composerShell: read('pi-chat-panel [class~="max-w-3xl"][class~="mx-auto"][class~="px-2"]'),
			editorCard: read("message-editor > .bg-card"),
			messageShell: read('pi-chat-panel [class~="max-w-3xl"][class~="mx-auto"][class~="p-4"]'),
			modelButton: read('message-editor button[class~="h-8"][class~="text-xs"]'),
			sendButton: readElement(sendButtons.at(-1), 'message-editor last button[class~="w-8"]'),
		};
	});
	if (!isWithin(metrics.composerShell.x, 12, 2) || !isWithin(metrics.composerShell.width, 366, 2) || !isWithin(metrics.composerShell.height, 120, 2)) {
		throw new Error(`Expected mobile active composer shell to keep the Chat LangChain 366px rail, got ${JSON.stringify(metrics.composerShell)}`);
	}
	if (!isWithin(metrics.editorCard.x, 12, 2) || !isWithin(metrics.editorCard.width, 366, 2) || !isWithin(metrics.editorCard.height, 76, 2)) {
		throw new Error(`Expected mobile active editor card to align with the Chat LangChain rail, got ${JSON.stringify(metrics.editorCard)}`);
	}
	if (!isWithin(metrics.messageShell.x, 12, 2) || !isWithin(metrics.messageShell.width, 366, 2)) {
		throw new Error(`Expected mobile active message shell to align with the Chat LangChain rail, got ${JSON.stringify(metrics.messageShell)}`);
	}
	if (!isWithin(metrics.modelButton.x, 28, 2) || !isWithin(metrics.modelButton.height, 36, 2) || !isWithin(metrics.sendButton.x, 322, 2) || !isWithin(metrics.sendButton.width, 40, 2)) {
		throw new Error(`Expected mobile active composer controls to mirror Chat LangChain footer positions, got ${JSON.stringify(metrics.modelButton)}/${JSON.stringify(metrics.sendButton)}`);
	}
	await page.evaluate(() => window.localStorage.setItem("pi-agent-web:sidebar-collapsed", "false"));
	await page.setViewportSize({ width: 1440, height: 982 });
	await page.waitForFunction(() => {
		const root = document.querySelector("pi-agent-web-app")?.shadowRoot;
		const sidebar = root?.querySelector(".sidebar");
		if (!sidebar) return false;
		return Math.round(sidebar.getBoundingClientRect().width) === 224;
	});
}

async function assertThreadRailDensity(page) {
	const threadRows = await page.locator(".sidebar .thread-item").evaluateAll((rows) =>
		rows.map((row) => ({
			actionPointerEvents: row.querySelector(".thread-action")
				? getComputedStyle(row.querySelector(".thread-action")).pointerEvents
				: "",
			actionAriaHidden: row.querySelector(".thread-action")?.getAttribute("aria-hidden") || "",
			actionAriaLabel: row.querySelector(".thread-action")?.getAttribute("aria-label") || "",
			actionTagName: row.querySelector(".thread-action")?.tagName.toLowerCase() || "",
			actionText: row.querySelector(".thread-action")?.textContent?.trim() || "",
			chips: [...row.querySelectorAll(".chip")].map((chip) => chip.textContent?.trim() || ""),
			dotCount: row.querySelectorAll(".thread-action-dots span").length,
			height: Math.round(row.getBoundingClientRect().height),
			titleX: Math.round(row.querySelector("strong")?.getBoundingClientRect().x || 0),
			text: row.textContent?.trim().replace(/\s+/g, " ") || "",
			width: Math.round(row.getBoundingClientRect().width),
			y: Math.round(row.getBoundingClientRect().y),
		})),
	);
	if (threadRows.length === 0) throw new Error("Expected at least one thread row in the sidebar");
	const rowsWithIdleChip = threadRows.filter((row) => row.chips.includes("idle"));
	if (rowsWithIdleChip.length > 0) {
		throw new Error(`Thread rail exposed idle status chips: ${JSON.stringify(rowsWithIdleChip)}`);
	}
	const rowsWithTextEllipsisAction = threadRows.filter((row) => row.actionText.includes("...") || row.dotCount !== 3);
	if (rowsWithTextEllipsisAction.length > 0) {
		throw new Error(`Thread rail action controls must render as CSS dots, got ${JSON.stringify(rowsWithTextEllipsisAction)}`);
	}
	const rowsWithInvisiblePointerTargets = threadRows.filter((row) => row.actionPointerEvents !== "none");
	if (rowsWithInvisiblePointerTargets.length > 0) {
		throw new Error(`Thread rail hidden actions must not create invisible pointer targets: ${JSON.stringify(rowsWithInvisiblePointerTargets)}`);
	}
	const rowsWithAccessibleHiddenActions = threadRows.filter(
		(row) => row.actionAriaHidden !== "" || row.actionTagName !== "button" || row.actionAriaLabel === "",
	);
	if (rowsWithAccessibleHiddenActions.length > 0) {
		throw new Error(`Thread rail actions must stay labelled buttons in the accessibility tree: ${JSON.stringify(rowsWithAccessibleHiddenActions)}`);
	}
	const looseRows = threadRows.filter((row) => row.height > 48 || !isWithin(row.width, 199, 2));
	if (looseRows.length > 0) {
		throw new Error(`Thread rail rows drifted away from compact Chat LangChain density: ${JSON.stringify(looseRows)}`);
	}
	const insetRows = threadRows.filter((row) => row.titleX > 16);
	if (insetRows.length > 0) {
		throw new Error(`Thread rail title text is too inset for Chat LangChain density: ${JSON.stringify(insetRows)}`);
	}
	const verticalGaps = threadRows.slice(1, 5).map((row, index) => row.y - threadRows[index].y - threadRows[index].height);
	const oversizedGaps = verticalGaps.filter((gap) => gap > 4);
	if (oversizedGaps.length > 0) {
		throw new Error(`Thread rail row gaps are too loose for Chat LangChain density: ${JSON.stringify(verticalGaps)}`);
	}
}

async function assertWorkbenchAvoidsChatInput(page) {
	const metrics = await page.evaluate(() => {
		const root = document.querySelector("pi-agent-web-app")?.shadowRoot;
		if (!root) throw new Error("Expected pi-agent-web-app shadow root");
		const sessionHost = root.querySelector("pi-agent-session-host");
		if (!sessionHost) throw new Error("Expected pi-agent-session-host");
		const read = (element) => {
			if (!element) throw new Error("Expected element for workbench avoidance metrics");
			const rect = element.getBoundingClientRect();
			const style = getComputedStyle(element);
			return {
				background: style.backgroundColor,
				right: Math.round(rect.right),
				width: Math.round(rect.width),
				x: Math.round(rect.x),
			};
		};
		return {
			composer: read(sessionHost.querySelector('pi-chat-panel [class~="max-w-3xl"][class~="mx-auto"][class~="px-2"]')),
			messageShell: read(sessionHost.querySelector('pi-chat-panel [class~="max-w-3xl"][class~="mx-auto"][class~="p-4"]')),
			workbench: read(root.querySelector(".workbench")),
		};
	});
	if (metrics.workbench.x - metrics.composer.right < 12 || metrics.workbench.x - metrics.messageShell.right < 12) {
		throw new Error(`Workbench overlaps the chat surface: ${JSON.stringify(metrics)}`);
	}
	if (metrics.workbench.background !== "rgb(5, 5, 5)") {
		throw new Error(`Workbench drawer must use the Chat LangChain panel plane, got ${JSON.stringify(metrics.workbench)}`);
	}
}

// The app skins the body-mounted packages/web-ui model dialog by injecting
// document-level CSS that targets mini-lit's internal wrapper structure
// (agent-model-selector > .fixed.inset-0 > .fixed). That DOM shape is not a
// public API: if a mini-lit/web-ui upgrade changes it, the skin silently
// stops applying and the dialog renders unstyled behind the shell. This
// contract fails loudly instead.
async function assertModelSelectorDialogContract(page) {
	const metrics = await page.evaluate(() => {
		const selector = document.querySelector("agent-model-selector");
		if (!selector) throw new Error("Expected a body-mounted agent-model-selector");
		const overlay = selector.querySelector(":scope > .fixed.inset-0");
		const panel = overlay?.querySelector(":scope > .fixed");
		if (!overlay || !panel) return { domShape: "drifted" };
		const overlayStyle = getComputedStyle(overlay);
		const panelStyle = getComputedStyle(panel);
		return {
			domShape: "expected",
			overlayPosition: overlayStyle.position,
			overlayZIndex: overlayStyle.zIndex,
			panelPosition: panelStyle.position,
			panelZIndex: panelStyle.zIndex,
			panelRadius: panelStyle.borderRadius,
			panelBackground: panelStyle.backgroundColor,
		};
	});
	if (metrics.domShape !== "expected") {
		throw new Error(
			"mini-lit model dialog DOM drifted: expected agent-model-selector > .fixed.inset-0 > .fixed; update ensureWebUiDialogStyles() in src/client/app.ts to match the new structure",
		);
	}
	if (
		metrics.overlayPosition !== "fixed" ||
		metrics.overlayZIndex !== "2147483000" ||
		metrics.panelPosition !== "fixed" ||
		metrics.panelZIndex !== "2147483001" ||
		metrics.panelRadius !== "16px" ||
		metrics.panelBackground !== "rgb(5, 5, 5)"
	) {
		throw new Error(`Model dialog skin stopped applying over mini-lit internals: ${JSON.stringify(metrics)}`);
	}
}

async function assertExtensionDialogVisualContract(page) {
	const metrics = await page.evaluate(() => {
		const root = document.querySelector("pi-agent-web-app")?.shadowRoot;
		if (!root) throw new Error("Expected pi-agent-web-app shadow root");
		const read = (selector) => {
			const element = root.querySelector(selector);
			if (!element) throw new Error(`Expected ${selector}`);
			const rect = element.getBoundingClientRect();
			const style = getComputedStyle(element);
			return {
				background: style.backgroundColor,
				borderRadius: style.borderRadius,
				display: style.display,
				fontSize: style.fontSize,
				gridTemplateColumns: style.gridTemplateColumns,
				height: Math.round(rect.height),
				padding: style.padding,
				width: Math.round(rect.width),
			};
		};
		return {
			actions: read(".modal-actions"),
			backdrop: read(".modal-backdrop"),
			modal: read(".modal"),
			title: read(".modal h2"),
		};
	});
	if (!isWithin(metrics.modal.width, 420, 2) || metrics.modal.borderRadius !== "16px" || metrics.modal.background !== "rgb(5, 5, 5)") {
		throw new Error(`Extension dialog drifted away from the Chat LangChain modal shell: ${JSON.stringify(metrics.modal)}`);
	}
	if (metrics.title.fontSize !== "20px") {
		throw new Error(`Extension dialog title should keep the Chat LangChain modal hierarchy, got ${JSON.stringify(metrics.title)}`);
	}
	if (metrics.actions.display !== "grid" || metrics.actions.gridTemplateColumns !== "172px 172px") {
		throw new Error(`Extension dialog actions should use balanced modal buttons, got ${JSON.stringify(metrics.actions)}`);
	}
	if (metrics.backdrop.display !== "grid") {
		throw new Error(`Extension dialog backdrop should keep the centered modal layout, got ${JSON.stringify(metrics.backdrop)}`);
	}
}

async function readMobileSidebarMetrics(page) {
	return page.evaluate(() => {
		const root = document.querySelector("pi-agent-web-app")?.shadowRoot;
		if (!root) throw new Error("Expected pi-agent-web-app shadow root");
		const read = (selector) => {
			const element = root.querySelector(selector);
			if (!element) return undefined;
			const rect = element.getBoundingClientRect();
			const style = getComputedStyle(element);
			return {
				display: style.display,
				height: Math.round(rect.height),
				opacity: style.opacity,
				position: style.position,
				text: element.textContent?.trim().replace(/\s+/g, " ") || "",
				width: Math.round(rect.width),
				x: Math.round(rect.x),
				y: Math.round(rect.y),
			};
		};
		return {
			actions: read(".chat-actions"),
			identity: read(".chat-identity.sidebar-hidden"),
			header: read(".chat > .header"),
			hideToggle: read(".sidebar .sidebar-toggle"),
			mobileMainMark: read(".chat-identity.sidebar-hidden .main-mark"),
			mobileMainTitle: read(".chat-identity.sidebar-hidden .main-chat-title"),
			mobileModelSettings: read(".chat-actions .model-settings"),
			mobileNewChat: read(".chat-actions .new-chat"),
			showToggle: read(".chat > .header .sidebar-toggle"),
			sidebar: read(".sidebar"),
		};
	});
}

async function readMobileEmptyMetrics(page) {
	return page.evaluate(() => {
		const root = document.querySelector("pi-agent-web-app")?.shadowRoot;
		if (!root) throw new Error("Expected pi-agent-web-app shadow root");
		const sessionHost = root.querySelector("pi-agent-session-host");
		if (!sessionHost) throw new Error("Expected pi-agent-session-host");
		const read = (selector) => {
			const element = sessionHost.querySelector(selector);
			if (!element) throw new Error(`Expected mobile empty element ${selector}`);
			const rect = element.getBoundingClientRect();
			const style = getComputedStyle(element);
			return {
				background: style.backgroundColor,
				borderWidth: style.borderWidth,
				height: Math.round(rect.height),
				radius: style.borderRadius,
				text: element.textContent?.trim() || "",
				width: Math.round(rect.width),
				x: Math.round(rect.x),
				y: Math.round(rect.y),
			};
		};
		const readActions = () =>
			[...sessionHost.querySelectorAll(".composer-preview button")].map((element) => {
				const before = getComputedStyle(element, "::before");
				const style = getComputedStyle(element);
				const rect = element.getBoundingClientRect();
				return {
					background: style.backgroundColor,
					borderWidth: style.borderWidth,
					beforeWidth: before.width,
					height: Math.round(rect.height),
					radius: style.borderRadius,
					width: Math.round(rect.width),
					x: Math.round(rect.x),
					y: Math.round(rect.y),
				};
			});
		const readPills = () =>
			[...sessionHost.querySelectorAll(".composer-preview-footer span")].map((element) => {
				const style = getComputedStyle(element);
				const rect = element.getBoundingClientRect();
				return {
					background: style.backgroundColor,
					borderWidth: style.borderWidth,
					height: Math.round(rect.height),
					justifyContent: style.justifyContent,
					paddingLeft: style.paddingLeft,
					radius: style.borderRadius,
					text: element.textContent?.trim() || "",
					width: Math.round(rect.width),
					x: Math.round(rect.x),
					y: Math.round(rect.y),
				};
			});
			return {
				composerPreview: read(".composer-preview"),
				composerPreviewActions: readActions(),
				composerPreviewFooter: read(".composer-preview-footer"),
				composerPreviewPlaceholder: read(".composer-placeholder"),
				composerPreviewPills: readPills(),
			composerPreviewShell: read(".composer-preview-shell"),
			empty: read(".empty"),
			emptyMark: read(".empty-mark"),
			emptyTitle: read(".empty h2"),
		};
	});
}

function isWithin(value, expected, tolerance) {
	return Math.abs(value - expected) <= tolerance;
}

function sendJson(response, status, body) {
	send(response, status, "application/json", JSON.stringify(body));
}

function send(response, status, contentType, body) {
	response.writeHead(status, { "content-type": `${contentType}; charset=utf-8` });
	response.end(body);
}

function encodeWebSocketTextFrame(text) {
	const payload = Buffer.from(text);
	if (payload.length < 126) return Buffer.concat([Buffer.from([0x81, payload.length]), payload]);
	if (payload.length <= 0xffff) {
		const header = Buffer.alloc(4);
		header[0] = 0x81;
		header[1] = 126;
		header.writeUInt16BE(payload.length, 2);
		return Buffer.concat([header, payload]);
	}
	const header = Buffer.alloc(10);
	header[0] = 0x81;
	header[1] = 127;
	header.writeBigUInt64BE(BigInt(payload.length), 2);
	return Buffer.concat([header, payload]);
}

function processShimPlugin() {
	return {
		name: "process-shim",
		setup(buildSetup) {
			buildSetup.onResolve({ filter: /^process$/ }, () => ({ path: resolve(root, "src/client/process-shim.ts") }));
		},
	};
}

function viteCssStubPlugin() {
	return {
		name: "vite-css-stub",
		setup(buildSetup) {
			buildSetup.onResolve({ filter: /\.css(\?url)?$/ }, (args) => ({
				path: args.path,
				namespace: "vite-css-stub",
			}));
			buildSetup.onLoad({ filter: /.*/, namespace: "vite-css-stub" }, (args) => ({
				contents: args.path.endsWith("?url") ? "export default '';" : "",
				loader: "js",
			}));
		},
	};
}
