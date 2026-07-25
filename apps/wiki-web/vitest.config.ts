import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const wikiPackage = (name: string) => fileURLToPath(new URL(`../../packages/${name}/src/index.ts`, import.meta.url));

export default defineConfig({
	resolve: {
		alias: {
			"@wiki-platform/contracts": wikiPackage("wiki-contracts"),
			"@wiki-platform/db": wikiPackage("wiki-db"),
			"@wiki-platform/pages": wikiPackage("wiki-pages"),
			"@wiki-platform/retrieval-client": wikiPackage("wiki-retrieval-client"),
			"@wiki-platform/worker": wikiPackage("wiki-worker"),
			"@wiki-platform/pack-mcu-dsp": wikiPackage("wiki-pack-mcu-dsp"),
		},
	},
	test: {
		environment: "node",
		globals: true,
	},
});
