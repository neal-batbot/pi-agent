import type { ExtensionUiRequest } from "../shared/types.js";
import { api } from "./api.js";
import { errorMessage } from "./workbench-audit.js";

type ExtensionUiPost = (path: string, init?: RequestInit) => Promise<unknown>;

export type ExtensionUiResponseResult =
	| { status: "completed" }
	| { message: string; status: "failed" }
	| { status: "skipped" };

export async function respondExtensionUiRequest(options: {
	request: ExtensionUiRequest | undefined;
	value: unknown;
	post?: ExtensionUiPost;
}): Promise<ExtensionUiResponseResult> {
	if (!options.request) return { status: "skipped" };
	const post = options.post || ((path: string, init?: RequestInit) => api<unknown>(path, init));
	try {
		await post(`/api/extension-ui/${encodeURIComponent(options.request.id)}/respond`, {
			method: "POST",
			body: JSON.stringify({
				sessionId: options.request.sessionId,
				value: options.value,
			}),
		});
		return { status: "completed" };
	} catch (error) {
		return { status: "failed", message: errorMessage(error) };
	}
}
