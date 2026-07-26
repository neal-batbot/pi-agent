export async function api<T>(path: string, init?: RequestInit): Promise<T> {
	const response = await fetch(path, {
		...init,
		headers: {
			"content-type": "application/json",
			...init?.headers,
		},
	});
	if (!response.ok) {
		throw new Error(await readResponseErrorMessage(response));
	}
	return (await response.json()) as T;
}

async function readResponseErrorMessage(response: Response): Promise<string> {
	try {
		const body = (await response.json()) as unknown;
		if (isRecord(body) && typeof body.error === "string" && body.error.trim()) {
			return body.error;
		}
	} catch {
		// Fall back to the HTTP status when a server or proxy sends a non-JSON error.
	}
	return `Request failed: ${response.status}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}
