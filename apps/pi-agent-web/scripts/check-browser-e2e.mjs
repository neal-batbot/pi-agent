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
				'<!doctype html><html><body><pi-agent-web-app></pi-agent-web-app><script type="module" src="/bundle.js"></script></body></html>',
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

const browser = await chromium.launch({ headless: true });

try {
	const page = await browser.newPage();
	await page.goto(`http://127.0.0.1:${address.port}/`, { waitUntil: "domcontentloaded" });
	await page.getByPlaceholder("/path/to/project").waitFor({ timeout: 5_000 });
	await page.getByText("Projects").waitFor({ timeout: 5_000 });
	await page.getByPlaceholder("/path/to/project").fill(fixture.project.path);
	await page.getByRole("button", { name: "Add project" }).click();
	await waitFor(() => fixture.projectCreations.length === 1, "project creation request");
	const projectCreation = fixture.projectCreations[0];
	if (projectCreation.path !== fixture.project.path) {
		throw new Error(`Expected project creation path ${fixture.project.path}, got ${projectCreation.path}`);
	}
	await page.getByRole("button", { name: "New session" }).waitFor({ timeout: 5_000 });
	await page.getByRole("button", { name: "New session" }).click();
	await page.getByText("Loading session").waitFor({ timeout: 5_000 });
	resolveHistory();
	await page.locator("pi-chat-panel").waitFor({ timeout: 5_000 });
	await page.getByText("Hydrating JSONL history.").waitFor({ state: "detached", timeout: 5_000 });
	if (fixture.sessions.length !== 1) throw new Error(`Expected one created session, got ${fixture.sessions.length}`);
	const sessionNavItem = page.locator(".sidebar .item").filter({ hasText: "New session" }).first();
	await sessionNavItem.getByRole("button", { name: "Archive" }).click();
	await waitFor(() => fixture.sessionActions.includes("archive"), "session archive request");
	await sessionNavItem.getByRole("button", { name: "Restore" }).waitFor({ timeout: 5_000 });
	await sessionNavItem.getByRole("button", { name: "Restore" }).click();
	await waitFor(() => fixture.sessionActions.includes("restore"), "session restore request");
	await sessionNavItem.getByRole("button", { name: "Archive" }).waitFor({ timeout: 5_000 });
	await page.getByRole("button", { name: "Abort" }).click();
	await waitFor(() => fixture.sessionActions.includes("abort"), "session abort request");
	await page.locator(".chat-actions").filter({ hasText: "idle" }).waitFor({ timeout: 5_000 });
	await page.getByRole("button", { name: "Stop" }).click();
	await waitFor(() => fixture.sessionActions.includes("stop"), "session stop request");
	await page.locator(".chat-actions").filter({ hasText: "stopped" }).waitFor({ timeout: 5_000 });
	fixture.failNextStop = true;
	await page.getByRole("button", { name: "Stop" }).click();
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
	await page.getByRole("button", { name: "Actions" }).click();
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
	await page.getByRole("button", { name: "Actions" }).click();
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
	const textarea = page.getByPlaceholder("Type a message...");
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
	await page.getByRole("button", { name: "Actions" }).click();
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
	await page.getByRole("button", { name: "Actions" }).click();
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

	console.log(
		"Pi Agent Web browser e2e smoke passed (Add project -> workspace -> New session -> archive/restore -> abort/stop -> hydrate -> extension UI request -> model selector -> reload restore -> write preview -> overview -> diff viewer -> terminal activity -> artifact activity -> plugin diagnostics -> trusted plugin panel/action -> optimistic prompt -> package catalog pagination -> package job cancel -> privileged extension trust prompt -> package details -> runtime skill/prompt/command actions -> disabled runtime resource guard -> trusted package install/manage).",
	);
} finally {
	await browser.close();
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
