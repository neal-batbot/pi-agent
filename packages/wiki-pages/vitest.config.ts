import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
	resolve: {
		alias: {
			"@wiki-platform/contracts": fileURLToPath(new URL("../wiki-contracts/src/index.ts", import.meta.url)),
		},
	},
	test: {
		environment: "node",
		globals: true,
	},
});
