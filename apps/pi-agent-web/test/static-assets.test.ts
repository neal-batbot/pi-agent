import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { createMissingClientHtml, resolveStaticAssetRequest } from "../src/server/static-assets.js";

describe("static asset fallback", () => {
	it("returns a development hint when the built client is missing", () => {
		const html = createMissingClientHtml();

		expect(html).toContain("Pi Agent Web server is running");
		expect(html).toContain("dist/client/index.html");
		expect(html).toContain("http://127.0.0.1:8505/");
		expect(html).not.toContain('"error"');
		expect(html).not.toContain("Not found");
	});

	it("resolves production-style built client assets with content types", async () => {
		const clientDistDir = await mkdtemp(join(tmpdir(), "pi-agent-web-static-assets-"));
		await writeFile(join(clientDistDir, "index.html"), "<!doctype html>", "utf8");
		await writeFile(join(clientDistDir, "app.js"), "console.log('pi-agent-web')", "utf8");
		await writeFile(join(clientDistDir, "app.css"), "body {}", "utf8");

		expect(resolveStaticAssetRequest({ clientDistDir, method: "GET", pathname: "/" })).toEqual({
			type: "file",
			filePath: join(clientDistDir, "index.html"),
			contentType: "text/html",
		});
		expect(resolveStaticAssetRequest({ clientDistDir, method: "GET", pathname: "/app.js" })).toEqual({
			type: "file",
			filePath: join(clientDistDir, "app.js"),
			contentType: "text/javascript",
		});
		expect(resolveStaticAssetRequest({ clientDistDir, method: "GET", pathname: "/app.css" })).toEqual({
			type: "file",
			filePath: join(clientDistDir, "app.css"),
			contentType: "text/css",
		});
	});

	it("returns a missing-client result for the server root when index.html is absent", async () => {
		const clientDistDir = await mkdtemp(join(tmpdir(), "pi-agent-web-static-missing-client-"));

		expect(resolveStaticAssetRequest({ clientDistDir, method: "GET", pathname: "/" })).toEqual({
			type: "missing-client",
		});
		expect(resolveStaticAssetRequest({ clientDistDir, method: "POST", pathname: "/" })).toEqual({
			type: "not-found",
		});
	});

	it("rejects static asset paths that escape the built client directory", async () => {
		const parentDir = await mkdtemp(join(tmpdir(), "pi-agent-web-static-parent-"));
		const clientDistDir = join(parentDir, "client");
		const outsidePath = join(parentDir, "secret.txt");
		await writeFile(outsidePath, "secret", "utf8");

		expect(resolveStaticAssetRequest({ clientDistDir, method: "GET", pathname: "/../secret.txt" })).toEqual({
			type: "not-found",
		});
		expect(resolveStaticAssetRequest({ clientDistDir, method: "GET", pathname: resolve(outsidePath) })).toEqual({
			type: "not-found",
		});
	});
});
