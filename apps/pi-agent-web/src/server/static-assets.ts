import { existsSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { extname, resolve, sep } from "node:path";

export interface StaticAssetRequest {
	clientDistDir: string;
	method: string;
	pathname: string;
}

export type StaticAssetResolution =
	| { type: "file"; filePath: string; contentType: string }
	| { type: "missing-client" }
	| { type: "not-found" };

export function createMissingClientHtml(): string {
	return `<!doctype html>
<html lang="en">
	<head>
		<meta charset="utf-8">
		<title>Pi Agent Web</title>
		<style>
			body { font-family: system-ui, sans-serif; margin: 3rem; line-height: 1.5; color: #1f2937; }
			code, a { font-weight: 600; }
		</style>
	</head>
	<body>
		<h1>Pi Agent Web server is running</h1>
		<p>The built client was not found at <code>dist/client/index.html</code>.</p>
		<p>For development, keep this server on port 8504 and open <a href="http://127.0.0.1:8505/">http://127.0.0.1:8505/</a>.</p>
		<p>For production-style serving, build the client first, then restart this server.</p>
	</body>
</html>`;
}

export function sendMissingClientHtml(response: ServerResponse): void {
	response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
	response.end(createMissingClientHtml());
}

export function resolveStaticAssetRequest(request: StaticAssetRequest): StaticAssetResolution {
	const relativePath = request.pathname === "/" ? "index.html" : request.pathname.replace(/^\/+/, "");
	const filePath = resolve(request.clientDistDir, relativePath);
	const isInsideClientDist =
		filePath === request.clientDistDir || filePath.startsWith(`${request.clientDistDir}${sep}`);
	if (!isInsideClientDist || !existsSync(filePath)) {
		if (
			request.method === "GET" &&
			request.pathname === "/" &&
			!existsSync(resolve(request.clientDistDir, "index.html"))
		) {
			return { type: "missing-client" };
		}
		return { type: "not-found" };
	}
	const extension = extname(filePath);
	const contentType = extension === ".js" ? "text/javascript" : extension === ".css" ? "text/css" : "text/html";
	return { type: "file", filePath, contentType };
}
