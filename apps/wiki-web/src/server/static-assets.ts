import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ApiRequestContext } from "./http.js";

const CONTENT_TYPES: Readonly<Record<string, string>> = {
	".html": "text/html; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".svg": "image/svg+xml",
	".woff2": "font/woff2",
	".png": "image/png",
	".ico": "image/x-icon",
};

export function clientDistDir(): string {
	return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "dist");
}

/**
 * Serves the built browser client.
 *
 * The path is resolved and then checked to be inside `dist`, rather than the
 * request being pattern-matched for `..`. Percent-encoding, Unicode normalization
 * and symlinks all defeat pattern matching; resolution does not.
 */
export async function serveStatic(context: ApiRequestContext, distDir = clientDistDir()): Promise<void> {
	const { response, url, method } = context;

	if (method !== "GET" && method !== "HEAD") {
		response.writeHead(405, { allow: "GET, HEAD" });
		response.end();
		return;
	}

	const requested = url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname).replace(/^\/+/, "");
	const resolved = path.resolve(distDir, requested);
	if (resolved !== distDir && !resolved.startsWith(distDir + path.sep)) {
		response.writeHead(403).end();
		return;
	}

	try {
		const body = await readFile(resolved);
		response.writeHead(200, {
			"content-type": CONTENT_TYPES[path.extname(resolved)] ?? "application/octet-stream",
			"content-length": String(body.byteLength),
		});
		response.end(method === "HEAD" ? undefined : body);
	} catch {
		// Single-page app: unknown paths fall back to index.html so client-side
		// routes survive a reload, but a missing build says so plainly.
		try {
			const shell = await readFile(path.join(distDir, "index.html"));
			response.writeHead(200, {
				"content-type": CONTENT_TYPES[".html"],
				"content-length": String(shell.byteLength),
			});
			response.end(shell);
		} catch {
			const message = Buffer.from(
				"<!doctype html><title>Wiki platform</title><p>The browser client has not been built. Run <code>npm run build</code> in apps/wiki-web.</p>",
				"utf8",
			);
			response.writeHead(200, {
				"content-type": CONTENT_TYPES[".html"],
				"content-length": String(message.byteLength),
			});
			response.end(message);
		}
	}
}
