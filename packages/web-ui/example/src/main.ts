import "@mariozechner/mini-lit/dist/ThemeToggle.js";
import "@mariozechner/mini-lit/dist/MarkdownBlock.js";
import type { Model, TextContent } from "@earendil-works/pi-ai";
import {
	type AgentState,
	AppStorage,
	ChatPanel,
	CustomProvidersStore,
	createJavaScriptReplTool,
	IndexedDBStorageBackend,
	// PersistentStorageDialog, // TODO: Fix - currently broken
	ProviderKeysStore,
	ProvidersModelsTab,
	ProxyTab,
	SessionListDialog,
	SessionsStore,
	SettingsDialog,
	SettingsStore,
	setAppStorage,
} from "@earendil-works/pi-web-ui";
import { html, render } from "lit";
import {
	Bell,
	Check,
	ChevronDown,
	Cpu,
	ExternalLink,
	History,
	LogIn,
	LogOut,
	Plus,
	RefreshCw,
	Settings,
	ShieldCheck,
	User,
} from "lucide";
import { Agent } from "../../../agent/dist/agent.js";
import type { AgentMessage } from "../../../agent/dist/types.js";
import type { SessionMetadata } from "../../src/storage/types.js";
import "./app.css";
import { icon } from "@mariozechner/mini-lit";
import { Button } from "@mariozechner/mini-lit/dist/Button.js";
import { Input } from "@mariozechner/mini-lit/dist/Input.js";
import {
	type BarbotAuthState,
	clearBarbotLogin,
	consumeBarbotAuthCallback,
	getCachedBarbotAuthState,
	loadBarbotAuthState,
	openBarbotDashboard,
	redirectToBarbotLogin,
} from "./barbot-auth.js";
import { createSystemNotification, customConvertToLlm, registerCustomMessageRenderers } from "./custom-messages.js";
import {
	AVAILABLE_MODELS,
	createHybridStreamFn,
	DIFY_MODEL,
	getDifyUserId,
	getStoredDifyConversationId,
	setStoredDifyConversationId,
} from "./dify.js";

// Register custom message renderers
registerCustomMessageRenderers();

// Create stores
const settings = new SettingsStore();
const providerKeys = new ProviderKeysStore();
const sessions = new SessionsStore();
const customProviders = new CustomProvidersStore();

// Gather configs
const configs = [
	settings.getConfig(),
	SessionsStore.getMetadataConfig(),
	providerKeys.getConfig(),
	customProviders.getConfig(),
	sessions.getConfig(),
];

// Create backend
const backend = new IndexedDBStorageBackend({
	dbName: "pi-web-ui-example",
	version: 2, // Incremented for custom-providers store
	stores: configs,
});

// Wire backend to stores
settings.setBackend(backend);
providerKeys.setBackend(backend);
customProviders.setBackend(backend);
sessions.setBackend(backend);

// Create and set app storage
const storage = new AppStorage(settings, providerKeys, sessions, customProviders, backend);
setAppStorage(storage);

let currentSessionId: string | undefined;
let currentTitle = "";
let isEditingTitle = false;
let agent: Agent;
let chatPanel: ChatPanel;
let agentUnsubscribe: (() => void) | undefined;
let currentDifyConversationId: string | undefined;
let recentSessions: SessionMetadata[] = [];
let barbotAuth: BarbotAuthState = { status: "loading" };
let isAccountMenuOpen = false;
let isModelMenuOpen = false;
const difyUserId = getDifyUserId();

const generateTitle = (messages: AgentMessage[]): string => {
	const firstUserMsg = messages.find((m) => m.role === "user");
	if (!firstUserMsg) return "";

	let text = "";
	const content = firstUserMsg.content;

	if (typeof content === "string") {
		text = content;
	} else {
		const textBlocks = content.filter((c): c is TextContent => c.type === "text");
		text = textBlocks.map((c) => c.text || "").join(" ");
	}

	text = text.trim();
	if (!text) return "";

	const sentenceEnd = text.search(/[.!?]/);
	if (sentenceEnd > 0 && sentenceEnd <= 50) {
		return text.substring(0, sentenceEnd + 1);
	}
	return text.length <= 50 ? text : `${text.substring(0, 47)}...`;
};

const shouldSaveSession = (messages: AgentMessage[]): boolean => {
	const hasUserMsg = messages.some((m) => m.role === "user");
	const hasAssistantMsg = messages.some((m) => m.role === "assistant");
	return hasUserMsg && hasAssistantMsg;
};

const formatRelativeTime = (isoTime: string): string => {
	const timestamp = Date.parse(isoTime);
	if (!Number.isFinite(timestamp)) return "unknown";
	const deltaMs = Date.now() - timestamp;
	const deltaMinutes = Math.floor(deltaMs / 60000);
	if (deltaMinutes < 1) return "just now";
	if (deltaMinutes < 60) return `${deltaMinutes}m ago`;
	const deltaHours = Math.floor(deltaMinutes / 60);
	if (deltaHours < 24) return `${deltaHours}h ago`;
	const deltaDays = Math.floor(deltaHours / 24);
	if (deltaDays < 7) return `${deltaDays}d ago`;
	return new Date(timestamp).toLocaleDateString();
};

const refreshRecentSessions = async () => {
	if (!storage.sessions) {
		recentSessions = [];
		return;
	}
	const metadata = await storage.sessions.getAllMetadata();
	recentSessions = metadata
		.slice()
		.sort((a, b) => Date.parse(b.lastModified) - Date.parse(a.lastModified))
		.slice(0, 20);
};

const saveSession = async () => {
	if (!storage.sessions || !currentSessionId || !agent || !currentTitle) return;

	const state = agent.state;
	if (!shouldSaveSession(state.messages)) return;

	try {
		// Create session data
		const sessionData = {
			id: currentSessionId,
			title: currentTitle,
			model: state.model!,
			thinkingLevel: state.thinkingLevel,
			messages: state.messages,
			createdAt: new Date().toISOString(),
			lastModified: new Date().toISOString(),
		};

		// Create session metadata
		const metadata = {
			id: currentSessionId,
			title: currentTitle,
			createdAt: sessionData.createdAt,
			lastModified: sessionData.lastModified,
			messageCount: state.messages.length,
			usage: {
				input: 0,
				output: 0,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: 0,
				cost: {
					input: 0,
					output: 0,
					cacheRead: 0,
					cacheWrite: 0,
					total: 0,
				},
			},
			modelId: state.model?.id || null,
			thinkingLevel: state.thinkingLevel,
			preview: generateTitle(state.messages),
		};

		await storage.sessions.save(sessionData, metadata);
		if (currentDifyConversationId) {
			setStoredDifyConversationId(currentSessionId, currentDifyConversationId);
		}
		await refreshRecentSessions();
	} catch (err) {
		console.error("Failed to save session:", err);
	}
};

const updateUrl = (sessionId: string) => {
	const url = new URL(window.location.href);
	url.searchParams.set("session", sessionId);
	window.history.replaceState({}, "", url);
};

const createAgent = async (initialState?: Partial<AgentState>) => {
	if (agentUnsubscribe) {
		agentUnsubscribe();
	}

	if (!currentSessionId) {
		currentSessionId = crypto.randomUUID();
		updateUrl(currentSessionId);
	}
	if (!currentTitle) {
		currentTitle = "New chat";
	}

	agent = new Agent({
		initialState: initialState || {
			systemPrompt: "",
			model: DIFY_MODEL,
			thinkingLevel: "off",
			messages: [],
			tools: [],
		},
		// Custom transformer: convert custom messages to LLM-compatible format
		convertToLlm: customConvertToLlm,
		streamFn: createHybridStreamFn({
			getConversationId: () => currentDifyConversationId,
			setConversationId: (conversationId) => {
				currentDifyConversationId = conversationId;
				if (currentSessionId) {
					setStoredDifyConversationId(currentSessionId, conversationId);
				}
			},
			getUserId: () => difyUserId,
			getAuthToken: () => (barbotAuth.status === "authenticated" ? barbotAuth.token : undefined),
		}),
	});

	agentUnsubscribe = agent.subscribe(async (event: any) => {
		if (event.type !== "message_end" && event.type !== "agent_end") {
			return;
		}

		const messages = agent.state.messages;

		// Generate title after first successful response
		if (shouldSaveSession(messages)) {
			const generatedTitle = generateTitle(messages);
			if (generatedTitle && (!currentTitle || currentTitle === "New chat")) {
				currentTitle = generatedTitle;
			}
		}

		// Auto-save
		if (currentSessionId) {
			await saveSession();
		}

		renderApp();
	});

	await chatPanel.setAgent(agent, {
		// Provider keys live in the local BFF (.env); skip browser ProviderKeys gate for server-backed models.
		onApiKeyRequired: async (provider) => AVAILABLE_MODELS.some((model) => model.provider === provider),
		toolsFactory: (_agent, _agentInterface, _artifactsPanel, runtimeProvidersFactory) => {
			// Create javascript_repl tool with access to attachments + artifacts
			const replTool = createJavaScriptReplTool();
			replTool.runtimeProvidersFactory = runtimeProvidersFactory;
			return [replTool];
		},
	});

	if (chatPanel.agentInterface) {
		chatPanel.agentInterface.enableAttachments = false;
		chatPanel.agentInterface.enableModelSelector = false;
		chatPanel.agentInterface.enableThinkingSelector = false;
	}
};

const loadSession = async (sessionId: string): Promise<boolean> => {
	if (!storage.sessions) return false;

	const sessionData = await storage.sessions.get(sessionId);
	if (!sessionData) {
		console.error("Session not found:", sessionId);
		return false;
	}

	currentSessionId = sessionId;
	currentDifyConversationId = getStoredDifyConversationId(sessionId);
	const metadata = await storage.sessions.getMetadata(sessionId);
	currentTitle = metadata?.title || "";

	await createAgent({
		model:
			AVAILABLE_MODELS.find(
				(model) => model.id === sessionData.model?.id && model.provider === sessionData.model?.provider,
			) || DIFY_MODEL,
		thinkingLevel: sessionData.thinkingLevel,
		messages: sessionData.messages,
		tools: [],
	});

	await refreshRecentSessions();
	updateUrl(sessionId);
	renderApp();
	return true;
};

const newSession = () => {
	currentDifyConversationId = undefined;
	const url = new URL(window.location.href);
	url.search = "";
	window.location.href = url.toString();
};

const openSessionList = () => {
	SessionListDialog.open(
		async (sessionId) => {
			await loadSession(sessionId);
		},
		(deletedSessionId) => {
			// Only reload if the current session was deleted
			if (deletedSessionId === currentSessionId) {
				newSession();
			}
		},
	);
};

const refreshBarbotAuth = async () => {
	const cached = getCachedBarbotAuthState();
	barbotAuth = cached || { status: "loading" };
	renderApp();
	barbotAuth = await loadBarbotAuthState();
	renderApp();
};

const signOutBarbot = () => {
	clearBarbotLogin();
	barbotAuth = { status: "anonymous" };
	isAccountMenuOpen = false;
	renderApp();
};

const switchBarbotAccount = () => {
	clearBarbotLogin();
	isAccountMenuOpen = false;
	redirectToBarbotLogin();
};

const getBarbotAccountLabel = () => {
	if (barbotAuth.status !== "authenticated") return "";
	const user = barbotAuth.user;
	return user.name || user.email || user.label || "Barbot account";
};

const getPlanLabel = () => {
	if (barbotAuth.status !== "authenticated") return "";
	const plan = barbotAuth.entitlement?.plan;
	return plan ? `${plan} plan` : "Account connected";
};

const getCurrentModel = () => agent?.state.model || DIFY_MODEL;

const getModelProviderLabel = (provider: string) => (provider === "dify" ? "BatBot" : provider);

const selectModel = async (model: Model<any>) => {
	if (!agent) return;
	agent.state.model = model;
	isModelMenuOpen = false;
	if (currentSessionId) {
		await saveSession();
	}
	renderApp();
};

const renderModelSelector = () => {
	const currentModel = getCurrentModel();
	return html`<div class="example-model-selector">
		<button
			class="example-model-button"
			title="Select model"
			@click=${() => {
				isModelMenuOpen = !isModelMenuOpen;
				isAccountMenuOpen = false;
				renderApp();
			}}
		>
			<span class="example-model-icon">${icon(Cpu, "sm")}</span>
			<span class="example-model-copy">
				<span class="example-model-name">${currentModel.name || currentModel.id}</span>
				<span class="example-model-provider">${getModelProviderLabel(currentModel.provider)}</span>
			</span>
			<span class="example-model-chevron">${icon(ChevronDown, "sm")}</span>
		</button>
		${
			isModelMenuOpen
				? html`<div class="example-model-menu">
					<div class="example-model-menu-header">
						<div class="example-model-menu-title">Select model</div>
						<div class="example-model-menu-subtitle">Only available models are shown</div>
					</div>
					${AVAILABLE_MODELS.map(
						(model) => html`<button
							class="example-model-option ${model.id === currentModel.id ? "is-active" : ""}"
							@click=${() => selectModel(model)}
						>
							<span class="example-model-option-main">
								<span class="example-model-option-name">${model.name || model.id}</span>
								<span class="example-model-option-meta"
									>${getModelProviderLabel(model.provider)} · ${model.contextWindow.toLocaleString()} context</span
								>
							</span>
							${model.id === currentModel.id ? html`<span>${icon(Check, "sm")}</span>` : ""}
						</button>`,
					)}
				</div>`
				: ""
		}
	</div>`;
};

const renderBarbotAccount = () => {
	if (barbotAuth.status === "loading") {
		return html`<button class="example-account-pill" disabled>
			<span class="example-action-icon">${icon(RefreshCw, "sm")}</span>
			<span class="sidebar-label">Checking...</span>
		</button>`;
	}

	if (barbotAuth.status === "authenticated") {
		const label = getBarbotAccountLabel();
		const entitlement = barbotAuth.entitlement;
		return html`<div class="example-account-wrap">
			<button
				class="example-account-pill is-authenticated"
				title=${label}
				@click=${() => {
					isAccountMenuOpen = !isAccountMenuOpen;
					renderApp();
				}}
			>
				<span class="example-action-icon">${icon(User, "sm")}</span>
				<span class="example-account-copy sidebar-label">
					<span class="example-account-name">${label}</span>
					<span class="example-account-plan">${getPlanLabel()}</span>
				</span>
			</button>
			${
				isAccountMenuOpen
					? html`<div class="example-account-menu">
						<div class="example-account-menu-header">
							<div class="example-account-menu-title">${label}</div>
							<div class="example-account-menu-subtitle">${barbotAuth.user.email || barbotAuth.user.id}</div>
						</div>
						<div class="example-account-status">
							<span class="example-action-icon">${icon(ShieldCheck, "sm")}</span>
							<span>${entitlement?.plan ? `${entitlement.plan} plan` : "Connected to Barbot"}</span>
						</div>
						${
							typeof entitlement?.remainingTokens === "number"
								? html`<div class="example-account-metric">
									<span>Tokens left</span>
									<strong>${entitlement.remainingTokens.toLocaleString()}</strong>
								</div>`
								: ""
						}
						${
							typeof entitlement?.remainingCredits === "number"
								? html`<div class="example-account-metric">
									<span>Credits</span>
									<strong>${entitlement.remainingCredits.toLocaleString()}</strong>
								</div>`
								: ""
						}
						<div class="example-account-actions">
							<button @click=${refreshBarbotAuth}>
								<span>${icon(RefreshCw, "sm")}</span>
								Refresh
							</button>
							<button @click=${openBarbotDashboard}>
								<span>${icon(ExternalLink, "sm")}</span>
								Barbot Dashboard
							</button>
							<button @click=${switchBarbotAccount}>
								<span>${icon(LogIn, "sm")}</span>
								Switch account
							</button>
							<button class="is-danger" @click=${signOutBarbot}>
								<span>${icon(LogOut, "sm")}</span>
								Sign out
							</button>
						</div>
					</div>`
					: ""
			}
		</div>`;
	}

	const title = barbotAuth.status === "error" ? barbotAuth.message : "Sign in with Barbot";
	return html`<button class="example-account-pill is-action" title=${title} @click=${redirectToBarbotLogin}>
		<span class="example-action-icon">${icon(LogIn, "sm")}</span>
		<span class="example-account-copy sidebar-label">
			<span class="example-account-name">${barbotAuth.status === "error" ? "Reconnect" : "Sign in"}</span>
			<span class="example-account-plan">Barbot account</span>
		</span>
	</button>`;
};

// ============================================================================
// RENDER
// ============================================================================
const renderApp = () => {
	const app = document.getElementById("app");
	if (!app) return;

	const appHtml = html`
		<div class="example-shell">
			<aside class="example-sidebar">
				<div class="example-sidebar-top">
					<button class="example-primary-action" @click=${newSession}>
						<span class="example-action-icon">${icon(Plus, "sm")}</span>
						<span class="sidebar-label">New chat</span>
					</button>
					<div class="example-search-wrap">
						<input class="example-sidebar-search" placeholder="Search chats" />
					</div>
					<button class="example-sidebar-item" @click=${openSessionList} title="Sessions">
						<span class="example-action-icon">${icon(History, "sm")}</span>
						<span class="sidebar-label">Recent</span>
					</button>
				</div>

				<div class="example-sidebar-recent">
					<div class="example-sidebar-section-title sidebar-label">Recent</div>
					${
						recentSessions.length === 0
							? html`<div class="example-recent-placeholder sidebar-label">No recent chats yet.</div>`
							: html`<div class="example-recent-list">
									${recentSessions.map(
										(session) => html`<button
											class="example-recent-item ${session.id === currentSessionId ? "is-active" : ""}"
											@click=${async () => {
												await loadSession(session.id);
											}}
											title=${session.title}
										>
											<span class="example-recent-title">${session.title || "Untitled chat"}</span>
											<span class="example-recent-preview">${session.preview || "No preview available"}</span>
											<span class="example-recent-time">${formatRelativeTime(session.lastModified)}</span>
										</button>`,
									)}
								</div>`
					}
				</div>

				<div class="example-sidebar-bottom">
					${Button({
						variant: "ghost",
						size: "sm",
						children: html`<span class="example-action-icon">${icon(Settings, "sm")}</span>
							<span class="sidebar-label">Settings</span>`,
						onClick: () => SettingsDialog.open([new ProvidersModelsTab(), new ProxyTab()]),
						title: "Settings",
					})}
					<div class="example-theme-row">
						<span class="sidebar-label">Theme</span>
						<theme-toggle></theme-toggle>
					</div>
					${renderBarbotAccount()}
				</div>
			</aside>

			<div class="example-main-panel">
				<div class="example-main-topbar">
					${
						currentTitle
							? isEditingTitle
								? html`<div class="flex items-center gap-2">
									${Input({
										type: "text",
										value: currentTitle,
										className: "session-title-input text-sm w-72",
										onChange: async (e: Event) => {
											const newTitle = (e.target as HTMLInputElement).value.trim();
											if (newTitle && newTitle !== currentTitle && storage.sessions && currentSessionId) {
												await storage.sessions.updateTitle(currentSessionId, newTitle);
												currentTitle = newTitle;
											}
											isEditingTitle = false;
											renderApp();
										},
										onKeyDown: async (e: KeyboardEvent) => {
											if (e.key === "Enter") {
												const newTitle = (e.target as HTMLInputElement).value.trim();
												if (newTitle && newTitle !== currentTitle && storage.sessions && currentSessionId) {
													await storage.sessions.updateTitle(currentSessionId, newTitle);
													currentTitle = newTitle;
												}
												isEditingTitle = false;
												renderApp();
											} else if (e.key === "Escape") {
												isEditingTitle = false;
												renderApp();
											}
										},
									})}
								</div>`
								: html`<button
									class="example-title-button"
									@click=${() => {
										isEditingTitle = true;
										renderApp();
										requestAnimationFrame(() => {
											const input = app?.querySelector(".session-title-input input") as HTMLInputElement;
											if (input) {
												input.focus();
												input.select();
											}
										});
									}}
									title="Click to edit title"
								>
									${currentTitle}
								</button>`
							: html`<span class="example-title-label">mcuAgent_v2 - Dify</span>`
					}
					<div class="example-topbar-actions">
						${renderModelSelector()}
						${Button({
							variant: "ghost",
							size: "sm",
							children: icon(Bell, "sm"),
							onClick: () => {
								// Demo: Inject custom message (will appear on next agent run)
								if (agent) {
									agent.steer(
										createSystemNotification(
											"This is a custom message! It appears in the UI but is never sent to the LLM.",
										),
									);
								}
							},
							title: "Demo: Add Custom Notification",
						})}
					</div>
				</div>

				<div class="example-chat-wrap">
					<div class="example-chat-surface">
						${
							agent?.state.messages.length === 0
								? html`<div class="example-empty-state">
									<h1 class="example-empty-title">How can I help you today?</h1>
									<div class="example-empty-actions">
										<button class="example-empty-action">Create image</button>
										<button class="example-empty-action">Summarize notes</button>
										<button class="example-empty-action">Analyze text</button>
									</div>
								</div>`
								: ""
						}
						<div class="example-chat-panel-wrap">${chatPanel}</div>
						<div class="example-chat-footnote">AI can make mistakes. Verify important details.</div>
					</div>
				</div>
			</div>
		</div>
	`;

	render(appHtml, app);
};

// ============================================================================
// INIT
// ============================================================================
async function initApp() {
	const app = document.getElementById("app");
	if (!app) throw new Error("App container not found");

	const callbackRedirect = consumeBarbotAuthCallback();
	if (callbackRedirect) {
		window.history.replaceState({}, "", callbackRedirect);
	}

	// Show loading
	render(
		html`
			<div class="w-full h-screen flex items-center justify-center bg-background text-foreground">
				<div class="text-muted-foreground">Loading...</div>
			</div>
		`,
		app,
	);

	// TODO: Fix PersistentStorageDialog - currently broken
	// Request persistent storage
	// if (storage.sessions) {
	// 	await PersistentStorageDialog.request();
	// }

	// Create ChatPanel
	chatPanel = new ChatPanel();
	await refreshRecentSessions();
	void refreshBarbotAuth();

	// Check for session in URL
	const urlParams = new URLSearchParams(window.location.search);
	const sessionIdFromUrl = urlParams.get("session");

	if (sessionIdFromUrl) {
		const loaded = await loadSession(sessionIdFromUrl);
		if (!loaded) {
			// Session doesn't exist, redirect to new session
			newSession();
			return;
		}
	} else {
		await createAgent();
	}

	renderApp();
}

initApp();
