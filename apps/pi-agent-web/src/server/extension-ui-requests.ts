import { randomUUID } from "node:crypto";
import type { ExtensionUiRequest, ExtensionUiRequestKind } from "../shared/types.js";

interface StoredExtensionUiRequest extends ExtensionUiRequest {
	response?: ExtensionUiResponse;
}

export interface CreateExtensionUiRequestOptions {
	sessionId: string;
	kind: ExtensionUiRequestKind;
	expiresAt?: number;
	payload?: unknown;
}

export interface RespondExtensionUiRequestOptions {
	requestId: string;
	sessionId: string;
	value: unknown;
}

export interface ExtensionUiResponse {
	requestId: string;
	sessionId: string;
	respondedAt: number;
	value: unknown;
}

export class ExtensionUiRequestRegistry {
	readonly #requests = new Map<string, StoredExtensionUiRequest>();
	readonly #now: () => number;

	constructor(options: { now?: () => number } = {}) {
		this.#now = options.now ?? Date.now;
	}

	create(options: CreateExtensionUiRequestOptions): ExtensionUiRequest {
		const request: StoredExtensionUiRequest = {
			id: `ext-ui-${randomUUID()}`,
			sessionId: options.sessionId,
			kind: options.kind,
			status: "pending",
			createdAt: this.#now(),
			expiresAt: options.expiresAt,
			payload: options.payload,
		};
		this.#requests.set(request.id, request);
		return request;
	}

	get(requestId: string): ExtensionUiRequest | undefined {
		const request = this.#requests.get(requestId);
		if (!request) return undefined;
		if (this.isExpired(request)) {
			this.#requests.delete(requestId);
			return undefined;
		}
		return request;
	}

	respond(options: RespondExtensionUiRequestOptions): ExtensionUiResponse {
		const request = this.#requests.get(options.requestId);
		if (!request) {
			throw new Error(`Extension UI request not found: ${options.requestId}`);
		}
		if (request.sessionId !== options.sessionId) {
			throw new Error(`Extension UI request stale session: ${options.requestId}`);
		}
		if (request.status !== "pending") {
			throw new Error(`Extension UI request already responded: ${options.requestId}`);
		}
		if (this.isExpired(request)) {
			this.#requests.delete(options.requestId);
			throw new Error(`Extension UI request expired: ${options.requestId}`);
		}

		const response: ExtensionUiResponse = {
			requestId: request.id,
			sessionId: request.sessionId,
			respondedAt: this.#now(),
			value: options.value,
		};
		request.status = "responded";
		request.response = response;
		return response;
	}

	private isExpired(request: ExtensionUiRequest): boolean {
		return request.expiresAt !== undefined && request.expiresAt <= this.#now();
	}
}
