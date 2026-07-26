import type { WikiReader } from "@wiki-platform/pack-mcu-dsp";
import type { GitWikiStore, WikiIndex } from "@wiki-platform/pages";

/**
 * Builds the `WikiReader` every Knowledge Session's tools see.
 *
 * The only nontrivial behavior here is `writePage`: after the commit lands, the
 * in-memory search index is rebuilt from the store before returning, so the very
 * next question — in this session or any other — can find what was just
 * written. That rebuild is the whole mechanism behind the Wiki being able to
 * grow instead of staying frozen at its seed.
 */
export function createWikiReader(wikiStore: GitWikiStore, wikiIndex: WikiIndex): WikiReader {
	return {
		search: (query, limit) => wikiIndex.search(query, limit),
		readPage: (pageId, revision) => wikiStore.readPage(pageId, revision),
		writePage: async (pageId, frontmatter, body, commitMessage) => {
			const revision = await wikiStore.writePage(pageId, frontmatter, body, commitMessage);
			await wikiIndex.rebuildFrom(wikiStore);
			return revision;
		},
	};
}
