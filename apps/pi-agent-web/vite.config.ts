import { defineConfig } from "vite";
import { resolve } from "node:path";

export default defineConfig({
	root: ".",
	define: {
		process: { env: {} },
	},
	resolve: {
		alias: [
			{
				find: "@earendil-works/pi-web-ui/app.css",
				replacement: resolve(__dirname, "../../packages/web-ui/src/app.css"),
			},
			{
				find: "@earendil-works/pi-web-ui",
				replacement: resolve(__dirname, "../../packages/web-ui/src/index.ts"),
			},
			{
				find: "process",
				replacement: resolve(__dirname, "src/client/process-shim.ts"),
			},
		],
	},
	build: {
		outDir: "dist/client",
		emptyOutDir: true,
	},
	server: {
		host: "127.0.0.1",
		port: 8505,
		proxy: {
			"/api": {
				target: "http://127.0.0.1:8504",
				ws: true,
			},
		},
	},
});
