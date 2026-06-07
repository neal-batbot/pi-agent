import type { AssistantMessage } from "@earendil-works/pi-ai";

export interface BarbotConfig {
	baseUrl: string;
	apiKey: string;
	productCode: string;
}

export interface BarbotEntitlementPayload {
	allowed: boolean;
	product: string;
	plan: string;
	subscription_status?: string | null;
	quota?: Record<string, unknown>;
	features?: Record<string, unknown>;
}

export interface BarbotUsageRecord {
	product: string;
	type: "chat";
	provider: string;
	model: string;
	tokens: number;
	cost: number;
	metadata: Record<string, number>;
	timestamp: string;
}

interface BarbotApiResponse<T> {
	code?: number;
	message?: string;
	data?: T;
	error?: string | { message?: string };
}

export function resolveBarbotConfigFromEnv(env: NodeJS.ProcessEnv = process.env): BarbotConfig | undefined {
	const baseUrl = env.BARBOT_BASE_URL || env.BARBOT_URL;
	const apiKey = env.BARBOT_API_KEY;
	if (!baseUrl || !apiKey) {
		return undefined;
	}

	return {
		baseUrl,
		apiKey,
		productCode: env.BARBOT_PRODUCT_CODE || env.BARBOT_PRODUCT || "cli_agent",
	};
}

export function buildBarbotUsageRecord(
	message: Pick<AssistantMessage, "provider" | "model" | "usage" | "timestamp">,
	productCode: string,
): BarbotUsageRecord {
	return {
		product: productCode,
		type: "chat",
		provider: message.provider,
		model: message.model,
		tokens: message.usage.totalTokens,
		cost: message.usage.cost.total,
		metadata: {
			input_tokens: message.usage.input,
			output_tokens: message.usage.output,
			cache_read_tokens: message.usage.cacheRead,
			cache_write_tokens: message.usage.cacheWrite,
		},
		timestamp: new Date(message.timestamp ?? Date.now()).toISOString(),
	};
}

export function createBarbotClient(config: BarbotConfig & { fetcher?: typeof fetch }) {
	const baseUrl = config.baseUrl.replace(/\/+$/, "");
	const fetcher = config.fetcher ?? fetch;

	async function request<T>(path: string, init?: RequestInit): Promise<T> {
		const response = await fetcher(`${baseUrl}${path}`, {
			...init,
			headers: {
				Authorization: `Bearer ${config.apiKey}`,
				...(init?.body ? { "Content-Type": "application/json" } : {}),
				...(init?.headers ?? {}),
			},
		});
		const json = (await response.json().catch(() => null)) as BarbotApiResponse<T> | null;
		if (!response.ok || json?.code === -1) {
			const message =
				typeof json?.message === "string"
					? json.message
					: typeof json?.error === "string"
						? json.error
						: "barbot_request_failed";
			throw new Error(message);
		}
		return (json && "data" in json ? json.data : json) as T;
	}

	return {
		config,
		async checkEntitlement() {
			return request<BarbotEntitlementPayload>(
				`/api/v1/entitlement?product=${encodeURIComponent(config.productCode)}`,
				{ method: "GET" },
			);
		},
		async reportUsage(record: BarbotUsageRecord) {
			return request<{ success: boolean; id: string }>("/api/v1/usage/report", {
				method: "POST",
				body: JSON.stringify(record),
			});
		},
	};
}

export async function requireBarbotEntitlement(config: BarbotConfig | undefined): Promise<void> {
	if (!config) {
		return;
	}
	const entitlement = await createBarbotClient(config).checkEntitlement();
	if (!entitlement.allowed) {
		throw new Error(`barbot_entitlement_denied:${config.productCode}`);
	}
}

export function reportBarbotUsage(config: BarbotConfig | undefined, message: AssistantMessage): void {
	if (!config || message.stopReason === "error" || message.stopReason === "aborted") {
		return;
	}
	const client = createBarbotClient(config);
	const record = buildBarbotUsageRecord(message, config.productCode);
	void client.reportUsage(record).catch((error) => {
		console.warn(`[barbot] usage report failed: ${error instanceof Error ? error.message : String(error)}`);
	});
}
