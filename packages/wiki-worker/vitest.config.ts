import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
	resolve: {
		alias: {
			"@wiki-platform/contracts": fileURLToPath(new URL("../wiki-contracts/src/index.ts", import.meta.url)),
			"@wiki-platform/retrieval-client": fileURLToPath(new URL("../wiki-retrieval-client/src/index.ts", import.meta.url)),
			"@wiki-platform/pages": fileURLToPath(new URL("../wiki-pages/src/index.ts", import.meta.url)),
			"@wiki-platform/pack-mcu-dsp": fileURLToPath(new URL("../wiki-pack-mcu-dsp/src/index.ts", import.meta.url)),
		},
	},
	test: {
		environment: "node",
		globals: true,
	},
});
