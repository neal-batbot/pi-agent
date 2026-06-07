import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { OAuthCredentials, OAuthLoginCallbacks } from "@earendil-works/pi-ai";

type ProviderConfigPayload = {
	data?: {
		available?: boolean;
		baseUrl?: string;
		apiKey?: string;
		models?: string[];
		allowedModels?: string[];
		modelName?: string;
	};
};

const AUTH_AUDIENCE = "pi-coding-agent";
const DEFAULT_AUTH_URL = "https://barbot.chat";
const DEFAULT_DIRECT_BASE_URL = "https://harveycodeai.com/v1";
const DEFAULT_MODELS = ["gpt-5.3-codex", "gpt-5.2", "gpt-5.4"];

function cleanBaseUrl(value: string) {
	return value.replace(/\/+$/, "");
}

function getAuthBaseUrl() {
	return cleanBaseUrl(process.env.BARBOT_AUTH_URL || process.env.BARBOT_URL || process.env.BARBOT_BASE_URL || DEFAULT_AUTH_URL);
}

function getGatewayProduct() {
	return process.env.BARBOT_GATEWAY_PRODUCT || "pi-web-ui";
}

function getDirectBaseUrl() {
	return cleanBaseUrl(process.env.BARBOT_OPENAI_BASE_URL || DEFAULT_DIRECT_BASE_URL);
}

function parseModelList(value: string | undefined) {
	return (value || DEFAULT_MODELS.join(","))
		.split(",")
		.map((model) => model.trim())
		.filter(Boolean);
}

async function waitForBridgeToken(callbacks: OAuthLoginCallbacks): Promise<string> {
	const state = randomBytes(18).toString("hex");

	return new Promise((resolve, reject) => {
		const server = createServer((req, res) => {
			try {
				const url = new URL(req.url || "/", "http://127.0.0.1");
				if (url.pathname !== "/callback") {
					res.writeHead(404);
					res.end("Not found");
					return;
				}

				const returnedState = url.searchParams.get("state");
				const token = url.searchParams.get("token");
				if (returnedState !== state || !token) {
					res.writeHead(400, { "content-type": "text/html; charset=utf-8" });
					res.end("<h1>Barbot login failed</h1><p>Missing token or state mismatch.</p>");
					reject(new Error("Barbot login failed: missing token or state mismatch."));
					return;
				}

				res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
				res.end("<h1>Barbot login complete</h1><p>You can close this window and return to Pi Coding Agent.</p>");
				resolve(token);
			} finally {
				server.close();
			}
		});

		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => {
			const address = server.address() as AddressInfo;
			const redirectUri = `http://127.0.0.1:${address.port}/callback`;
			const authorizeUrl = new URL("/authorize-extension", getAuthBaseUrl());
			authorizeUrl.searchParams.set("state", state);
			authorizeUrl.searchParams.set("redirectUri", redirectUri);
			authorizeUrl.searchParams.set("audience", AUTH_AUDIENCE);
			callbacks.onAuth({
				url: authorizeUrl.toString(),
				instructions: "Sign in with Barbot, authorize Pi Coding Agent, then return here.",
			});
		});
	});
}

async function exchangeRelayConfig(bridgeToken: string) {
	const url = new URL("/api/v1/provider-config", getAuthBaseUrl());
	url.searchParams.set("product", getGatewayProduct());

	const response = await fetch(url, {
		method: "GET",
		headers: {
			Authorization: `Bearer ${bridgeToken}`,
		},
	});

	if (!response.ok) {
		throw new Error(`Barbot provider-config failed: ${response.status} ${await response.text()}`);
	}

	const payload = (await response.json()) as ProviderConfigPayload;
	const data = payload.data;
	if (!data?.available || !data.apiKey || !data.baseUrl) {
		throw new Error("Barbot provider-config is not available for this account or plan.");
	}

	return {
		access: data.apiKey,
		refresh: bridgeToken,
		expires: Date.now() + 9 * 60 * 1000,
		baseUrl: cleanBaseUrl(data.baseUrl),
		models: data.allowedModels || data.models || (data.modelName ? [data.modelName] : DEFAULT_MODELS),
	};
}

async function loginBarbot(callbacks: OAuthLoginCallbacks): Promise<OAuthCredentials> {
	const directRelayApiKey = process.env.BARBOT_RELAY_API_KEY;
	if (directRelayApiKey) {
		callbacks.onProgress?.("Using BARBOT_RELAY_API_KEY for headless Barbot login...");
		return {
			access: directRelayApiKey,
			refresh: process.env.BARBOT_BRIDGE_TOKEN || directRelayApiKey,
			expires: Date.now() + 9 * 60 * 1000,
			baseUrl: cleanBaseUrl(process.env.BARBOT_GATEWAY_BASE_URL || getDirectBaseUrl()),
			models: parseModelList(process.env.BARBOT_OPENAI_MODELS),
		};
	}

	const bridgeToken = process.env.BARBOT_BRIDGE_TOKEN;
	if (bridgeToken) {
		callbacks.onProgress?.("Exchanging BARBOT_BRIDGE_TOKEN for relay credentials...");
		return exchangeRelayConfig(bridgeToken);
	}

	if (process.env.BARBOT_HEADLESS_LOGIN === "1") {
		throw new Error("Headless Barbot login requires BARBOT_BRIDGE_TOKEN or BARBOT_RELAY_API_KEY");
	}

	callbacks.onProgress?.("Opening Barbot authorization page...");
	const browserBridgeToken = await waitForBridgeToken(callbacks);
	callbacks.onProgress?.("Exchanging Barbot account token for relay credentials...");
	return exchangeRelayConfig(browserBridgeToken);
}

async function refreshBarbot(credentials: OAuthCredentials): Promise<OAuthCredentials> {
	return exchangeRelayConfig(credentials.refresh);
}

function modelDefinitions() {
	return parseModelList(process.env.BARBOT_OPENAI_MODELS).map((model) => ({
		id: model,
		name: model,
		api: "openai-completions" as const,
		reasoning: model.includes("codex") || /gpt-5/i.test(model),
		input: ["text", "image"] as const,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 128000,
		maxTokens: 16384,
	}));
}

export default function barbotHarveyProvider(pi: ExtensionAPI) {
	pi.registerProvider("barbot-harvey", {
		name: "Barbot / Harvey Gateway",
		baseUrl: getDirectBaseUrl(),
		apiKey: "BARBOT_OPENAI_API_KEY",
		api: "openai-completions",
		models: modelDefinitions(),
		oauth: {
			name: "Barbot Account (Pi Coding Agent)",
			async login(callbacks) {
				return loginBarbot(callbacks);
			},
			async refreshToken(credentials) {
				return refreshBarbot(credentials);
			},
			getApiKey(credentials) {
				return credentials.access;
			},
			modifyModels(models, credentials) {
				const baseUrl = typeof credentials.baseUrl === "string" ? credentials.baseUrl : undefined;
				if (!baseUrl) return models;
				return models.map((model) => (model.provider === "barbot-harvey" ? { ...model, baseUrl } : model));
			},
		},
	});
}
