import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createWikiVfs } from "@wiki-platform/vfs";
import { createMcuDspExtensionFactory } from "../src/index.js";

export default async function (pi: ExtensionAPI): Promise<void> {
	const corpusRoot = process.env.MCU_CORPUS_ROOT;
	const wikiRoot = process.env.WIKI_REPO_PATH;
	if (!corpusRoot || !wikiRoot) {
		throw new Error("MCU_CORPUS_ROOT and WIKI_REPO_PATH must be set to load the NOVOSENSE MCU/DSP pack");
	}

	const vfs = await createWikiVfs({ corpusRoot, wikiRoot });
	createMcuDspExtensionFactory({ vfs })(pi);
}
