const BARBOT_TOKEN_STORAGE_KEY = "pi-web-ui-example:barbot-bridge-token";
const BARBOT_USER_STORAGE_KEY = "pi-web-ui-example:barbot-user";
const BARBOT_ENTITLEMENT_STORAGE_KEY = "pi-web-ui-example:barbot-entitlement";
const BARBOT_AUDIENCE = "vector-web-ui";

export type BarbotUser = {
	id: string;
	email?: string | null;
	name?: string | null;
	image?: string | null;
	label?: string | null;
};

export type BarbotEntitlement = {
	product?: string;
	plan?: string;
	features?: string[];
	remainingTokens?: number;
	remainingCredits?: number;
	periodEnd?: string;
};

export type BarbotAuthState =
	| { status: "loading" }
	| { status: "anonymous" }
	| { status: "authenticated"; token: string; user: BarbotUser; entitlement?: BarbotEntitlement }
	| { status: "error"; message: string };

function getStoredUser(): BarbotUser | undefined {
	const raw = window.localStorage.getItem(BARBOT_USER_STORAGE_KEY);
	if (!raw) return undefined;
	try {
		return JSON.parse(raw) as BarbotUser;
	} catch {
		return undefined;
	}
}

function saveBridgeSession(token: string, user: BarbotUser) {
	window.localStorage.setItem(BARBOT_TOKEN_STORAGE_KEY, token);
	window.localStorage.setItem(BARBOT_USER_STORAGE_KEY, JSON.stringify(user));
}

function getStoredEntitlement(): BarbotEntitlement | undefined {
	const raw = window.localStorage.getItem(BARBOT_ENTITLEMENT_STORAGE_KEY);
	if (!raw) return undefined;
	try {
		return JSON.parse(raw) as BarbotEntitlement;
	} catch {
		return undefined;
	}
}

function saveBridgeEntitlement(entitlement: BarbotEntitlement | undefined) {
	if (!entitlement) return;
	window.localStorage.setItem(BARBOT_ENTITLEMENT_STORAGE_KEY, JSON.stringify(entitlement));
}

function clearBridgeSession() {
	window.localStorage.removeItem(BARBOT_TOKEN_STORAGE_KEY);
	window.localStorage.removeItem(BARBOT_USER_STORAGE_KEY);
	window.localStorage.removeItem(BARBOT_ENTITLEMENT_STORAGE_KEY);
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
	const response = await fetch(url, {
		...init,
		cache: "no-store",
	});
	if (!response.ok) {
		throw new Error(`barbot_request_failed_${response.status}`);
	}
	return (await response.json()) as T;
}

export function consumeBarbotAuthCallback(): string | undefined {
	const url = new URL(window.location.href);
	if (url.pathname !== "/auth/callback") return undefined;

	const token = url.searchParams.get("token");
	const userId = url.searchParams.get("userId");
	const userLabel = url.searchParams.get("userLabel");
	const state = url.searchParams.get("state") || "/";

	if (token && userId) {
		saveBridgeSession(token, {
			id: userId,
			label: userLabel,
			name: userLabel,
			email: userLabel?.includes("@") ? userLabel : null,
		});
	}

	try {
		const redirect = new URL(state, window.location.origin);
		if (redirect.origin === window.location.origin) {
			return `${redirect.pathname}${redirect.search}${redirect.hash}`;
		}
	} catch {
		// Fall through to the default route.
	}
	return "/";
}

export function getCachedBarbotAuthState(): BarbotAuthState | undefined {
	const token = window.localStorage.getItem(BARBOT_TOKEN_STORAGE_KEY);
	const user = getStoredUser();
	if (!token || !user?.id) return undefined;
	return {
		status: "authenticated",
		token,
		user,
		entitlement: getStoredEntitlement(),
	};
}

export async function loadBarbotAuthState(): Promise<BarbotAuthState> {
	const storedToken = window.localStorage.getItem(BARBOT_TOKEN_STORAGE_KEY);
	if (storedToken) {
		try {
			const info = await fetchJson<{ data?: { user?: BarbotUser } }>("/api/barbot/user-info", {
				headers: {
					Authorization: `Bearer ${storedToken}`,
				},
			});
			const user = info.data?.user || getStoredUser();
			if (user?.id) {
				saveBridgeSession(storedToken, user);
				const entitlement = await loadBarbotEntitlement(storedToken);
				saveBridgeEntitlement(entitlement);
				return { status: "authenticated", token: storedToken, user, entitlement };
			}
		} catch {
			clearBridgeSession();
		}
	}

	try {
		const session = await fetchJson<{ data?: { authenticated?: boolean; user?: BarbotUser | null } }>(
			"/api/barbot/session",
			{ credentials: "include" },
		);
		if (!session.data?.authenticated || !session.data.user?.id) {
			return { status: "anonymous" };
		}

		const tokenResponse = await fetchJson<{ token?: string; user?: BarbotUser }>("/api/barbot/token", {
			credentials: "include",
		});
		if (!tokenResponse.token) {
			return { status: "error", message: "Barbot token missing" };
		}

		const user = tokenResponse.user || session.data.user;
		saveBridgeSession(tokenResponse.token, user);
		const entitlement = await loadBarbotEntitlement(tokenResponse.token);
		saveBridgeEntitlement(entitlement);
		return { status: "authenticated", token: tokenResponse.token, user, entitlement };
	} catch (error) {
		return {
			status: "error",
			message: error instanceof Error ? error.message : "Barbot auth unavailable",
		};
	}
}

async function loadBarbotEntitlement(token: string): Promise<BarbotEntitlement | undefined> {
	try {
		const payload = await fetchJson<{ data?: { entitlement?: BarbotEntitlement } }>("/api/barbot/entitlement", {
			headers: {
				Authorization: `Bearer ${token}`,
			},
		});
		return payload.data?.entitlement;
	} catch {
		return undefined;
	}
}

export function redirectToBarbotLogin() {
	const returnTo = `${window.location.pathname}${window.location.search}${window.location.hash}`;
	const redirectUri = `${window.location.origin}/auth/callback`;
	const url = new URL("/api/barbot/login", window.location.origin);
	url.searchParams.set("audience", BARBOT_AUDIENCE);
	url.searchParams.set("redirectUri", redirectUri);
	url.searchParams.set("state", returnTo);
	window.location.assign(url.toString());
}

export function openBarbotDashboard() {
	window.location.assign("/api/barbot/dashboard");
}

export function clearBarbotLogin() {
	clearBridgeSession();
}
