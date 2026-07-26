import { wikiTemplateRules } from "@wiki-platform/pack-mcu-dsp";
import { checkAgainstTemplate, type GitWikiStore, type WikiIndex } from "@wiki-platform/pages";
import type { VfsObservations, WikiVfs } from "@wiki-platform/vfs";

export interface PublishWikiChangesOptions {
	readonly vfs: WikiVfs;
	readonly observations: VfsObservations;
	readonly wikiStore: GitWikiStore;
	readonly wikiIndex: WikiIndex;
	readonly corpusRevision: string;
	readonly now?: () => string;
}

export interface PublishWikiChangesResult {
	readonly committedPageIds: string[];
	readonly deletedPageIds: string[];
}

interface WikiDraft {
	readonly pageId: string;
	readonly title: string;
	readonly template: string;
	readonly target?: string;
	readonly reviewScopes: string[];
	readonly sources: string[];
	readonly updatedAt: string;
	readonly body: string;
}

export async function publishWikiChanges(options: PublishWikiChangesOptions): Promise<PublishWikiChangesResult> {
	const candidates: WikiDraft[] = [];
	const deletedPageIds: string[] = [];
	const publishedPageIds = new Set(await options.wikiStore.listPageIds());
	for (const changedPath of options.observations.changedPaths) {
		if (!changedPath.startsWith("/wiki/")) {
			continue;
		}
		if (!changedPath.startsWith("/wiki/pages/")) {
			throw new Error(`Wiki change "${changedPath}" is outside /wiki/pages and cannot be published`);
		}
		const exists = await options.vfs.exists(changedPath);
		if (!exists) {
			if (changedPath.endsWith(".md")) {
				const pageId = changedPath.slice("/wiki/pages/".length, -".md".length);
				if (publishedPageIds.has(pageId)) {
					deletedPageIds.push(pageId);
				}
			}
			continue;
		}
		const stat = await options.vfs.stat(changedPath);
		if (stat.isDirectory) {
			continue;
		}
		if (!stat.isFile || !changedPath.endsWith(".md")) {
			throw new Error(`Wiki change "${changedPath}" is not a Markdown page`);
		}
		const pageId = changedPath.slice("/wiki/pages/".length, -".md".length);
		const draft = {
			...parseDraft(await options.vfs.readText(changedPath), pageId),
			updatedAt: (options.now ?? (() => new Date().toISOString()))(),
		};
		const problems = checkAgainstTemplate(
			{
				frontmatter: {
					pageId,
					title: draft.title,
					template: draft.template,
					...(draft.target ? { target: draft.target } : {}),
					corpusRevision: options.corpusRevision,
					reviewScopes: draft.reviewScopes,
					sources: draft.sources,
					updatedAt: draft.updatedAt,
					extra: {},
				},
				body: draft.body,
			},
			wikiTemplateRules(),
		);
		if (problems.length > 0) {
			throw new Error(problems.map((problem) => `${problem.code}: ${problem.message}`).join("; "));
		}
		candidates.push(draft);
	}

	const committedPageIds: string[] = [];
	for (const draft of candidates) {
		await options.wikiStore.writePage(
			draft.pageId,
			{
				title: draft.title,
				template: draft.template,
				...(draft.target ? { target: draft.target } : {}),
				corpusRevision: options.corpusRevision,
				reviewScopes: draft.reviewScopes,
				sources: draft.sources,
				updatedAt: draft.updatedAt,
				extra: {},
			},
			draft.body,
			`wiki: ${draft.pageId} @ ${options.corpusRevision}`,
		);
		committedPageIds.push(draft.pageId);
	}
	for (const pageId of deletedPageIds) {
		await options.wikiStore.deletePage(pageId, `wiki: remove ${pageId} @ ${options.corpusRevision}`);
	}
	if (committedPageIds.length > 0 || deletedPageIds.length > 0) {
		await options.wikiIndex.rebuildFrom(options.wikiStore);
	}
	return { committedPageIds, deletedPageIds };
}

function parseDraft(content: string, pathPageId: string): Omit<WikiDraft, "updatedAt"> {
	const normalized = content.replace(/\r\n/g, "\n");
	if (!normalized.startsWith("---\n")) {
		throw new Error(`Wiki draft "${pathPageId}" must start with frontmatter`);
	}
	const end = normalized.indexOf("\n---", 4);
	if (end === -1) {
		throw new Error(`Wiki draft "${pathPageId}" has unterminated frontmatter`);
	}
	const fields = new Map<string, string>();
	for (const line of normalized.slice(4, end).split("\n")) {
		if (line.trim() === "" || line.trimStart().startsWith("#")) {
			continue;
		}
		const separator = line.indexOf(":");
		if (separator === -1) {
			throw new Error(`Wiki draft "${pathPageId}" has invalid frontmatter line: ${line}`);
		}
		fields.set(line.slice(0, separator).trim(), line.slice(separator + 1).trim());
	}
	const declaredPageId = fields.get("pageId");
	if (declaredPageId && declaredPageId !== pathPageId) {
		throw new Error(`Wiki draft declares pageId "${declaredPageId}" but its path is "${pathPageId}"`);
	}
	return {
		pageId: pathPageId,
		title: required(fields, "title", pathPageId),
		template: required(fields, "template", pathPageId),
		...(fields.get("target") ? { target: fields.get("target") } : {}),
		reviewScopes: parseList(fields.get("reviewScopes")),
		sources: parseList(fields.get("sources")),
		body: normalized.slice(end + 4).replace(/^\n+/, ""),
	};
}

function required(fields: Map<string, string>, key: string, pageId: string): string {
	const value = fields.get(key);
	if (!value) {
		throw new Error(`Wiki draft "${pageId}" is missing "${key}"`);
	}
	return value;
}

function parseList(value: string | undefined): string[] {
	if (!value) {
		return [];
	}
	return value
		.replace(/^\[/, "")
		.replace(/\]$/, "")
		.split(",")
		.map((item) => item.trim())
		.filter(Boolean);
}
