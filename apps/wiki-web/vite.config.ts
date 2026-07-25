import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const wikiPackage = (name: string) => fileURLToPath(new URL(`../../packages/${name}/src/index.ts`, import.meta.url));

export default defineConfig({
	resolve: {
		alias: {
			"@wiki-platform/contracts": wikiPackage("wiki-contracts"),
		},
	},
	server: {
		proxy: {
			"/api": { target: "http://127.0.0.1:8604", changeOrigin: true },
		},
	},
	build: {
		outDir: "dist",
		emptyOutDir: true,
	},
});
