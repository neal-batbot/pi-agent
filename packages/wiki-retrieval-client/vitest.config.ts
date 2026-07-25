import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Resolve sibling wiki packages to their sources so tests never depend on a build
// step having run first.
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
