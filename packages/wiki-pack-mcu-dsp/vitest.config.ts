import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Resolve sibling wiki packages to their sources so tests never depend on a build
// step. The Pi packages are consumed from their built dist, the same way a real
// Pi Package installation would consume them.
export default defineConfig({
	resolve: {
		alias: {
			"@wiki-platform/contracts": fileURLToPath(new URL("../wiki-contracts/src/index.ts", import.meta.url)),
			"@wiki-platform/retrieval-client": fileURLToPath(new URL("../wiki-retrieval-client/src/index.ts", import.meta.url)),
			"@wiki-platform/pages": fileURLToPath(new URL("../wiki-pages/src/index.ts", import.meta.url)),
		},
	},
	test: {
		environment: "node",
		globals: true,
	},
});
