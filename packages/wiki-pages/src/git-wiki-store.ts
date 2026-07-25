import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { parseFrontmatter } from "./frontmatter.js";
import { type WikiPage, WikiPageError, type WikiRevisionRef } from "./types.js";

const run = promisify(execFile);

const PAGE_ID_PATTERN = /^[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)*$/;

export interface GitWikiStoreOptions {
	/** Working tree of the Published Wiki repository. */
	readonly repositoryPath: string;
	readonly gitBinary?: string;
}

/**
 * Read access to the Published Wiki.
 *
 * The Wiki is a Git repository because publication history has to be auditable
 * and a published claim has to remain readable at the revision it was published
 * at — an answer citing a page must be able to show the page as it was. Git gives
 * that for free; a database table would need it rebuilt.
 *
 * This class is read-only on purpose. Writing is the publisher's job, and the
 * publisher runs only after human review.
 */
export class GitWikiStore {
	private readonly repositoryPath: string;
	private readonly gitBinary: string;

	constructor(options: GitWikiStoreOptions) {
		this.repositoryPath = path.resolve(options.repositoryPath);
		this.gitBinary = options.gitBinary ?? "git";
	}

	get root(): string {
		return this.repositoryPath;
	}

	/** The commit the Published Wiki currently points at. */
	async currentRevision(): Promise<WikiRevisionRef> {
		const commit = (await this.git(["rev-parse", "HEAD"])).trim();
		const committedAt = (await this.git(["show", "-s", "--format=%cI", commit])).trim();
		return { commit, committedAt };
	}

	async listPageIds(): Promise<string[]> {
		const pagesDir = path.join(this.repositoryPath, "pages");
		const files = await this.walk(pagesDir).catch((error) => {
			throw new WikiPageError(
				"REPOSITORY_UNAVAILABLE",
				`Wiki repository at ${this.repositoryPath} has no readable pages/ directory`,
				{ cause: error },
			);
		});
		return files
			.filter((file) => file.endsWith(".md"))
			.map((file) => path.relative(pagesDir, file).replace(/\\/g, "/").replace(/\.md$/, ""))
			.sort();
	}

	/**
	 * Reads a page, optionally as of a past revision.
	 *
	 * `revision` is what makes a citation to the Wiki reproducible: a published
	 * answer can be re-rendered against the exact page text it was based on, even
	 * after later proposals changed it.
	 */
	async readPage(pageId: string, revision?: string): Promise<WikiPage> {
		const relativePath = this.pathForPageId(pageId);
		const content = revision
			? await this.readAtRevision(relativePath, revision)
			: await this.readFromWorkingTree(relativePath);
		const { frontmatter, body } = parseFrontmatter(content);
		if (frontmatter.pageId !== pageId) {
			throw new WikiPageError(
				"PAGE_INVALID",
				`Page at ${relativePath} declares pageId "${frontmatter.pageId}" but lives at "${pageId}"`,
			);
		}
		return { pageId, relativePath, frontmatter, body };
	}

	async readAllPages(): Promise<WikiPage[]> {
		const ids = await this.listPageIds();
		const pages: WikiPage[] = [];
		for (const pageId of ids) {
			pages.push(await this.readPage(pageId));
		}
		return pages;
	}

	/** Rejects a page id that could escape the `pages/` directory. */
	private pathForPageId(pageId: string): string {
		if (!PAGE_ID_PATTERN.test(pageId)) {
			throw new WikiPageError("PATH_REJECTED", `"${pageId}" is not a valid page id`);
		}
		return `pages/${pageId}.md`;
	}

	private async readFromWorkingTree(relativePath: string): Promise<string> {
		try {
			return await readFile(path.join(this.repositoryPath, relativePath), "utf8");
		} catch (error) {
			throw new WikiPageError("PAGE_NOT_FOUND", `No Wiki page at ${relativePath}`, { cause: error });
		}
	}

	private async readAtRevision(relativePath: string, revision: string): Promise<string> {
		if (!/^[0-9a-zA-Z._/-]+$/.test(revision)) {
			throw new WikiPageError("PATH_REJECTED", `"${revision}" is not a valid revision`);
		}
		try {
			return await this.git(["show", `${revision}:${relativePath}`]);
		} catch (error) {
			throw new WikiPageError("PAGE_NOT_FOUND", `No Wiki page at ${relativePath} in revision ${revision}`, {
				cause: error,
			});
		}
	}

	private async walk(directory: string): Promise<string[]> {
		const entries = await readdir(directory, { withFileTypes: true });
		const files: string[] = [];
		for (const entry of entries) {
			const full = path.join(directory, entry.name);
			if (entry.isDirectory()) {
				files.push(...(await this.walk(full)));
			} else if (entry.isFile()) {
				files.push(full);
			}
		}
		return files;
	}

	private async git(args: string[]): Promise<string> {
		try {
			const { stdout } = await run(this.gitBinary, ["-C", this.repositoryPath, ...args], {
				maxBuffer: 8 * 1024 * 1024,
			});
			return stdout;
		} catch (error) {
			throw new WikiPageError("REPOSITORY_UNAVAILABLE", `git ${args[0]} failed in ${this.repositoryPath}`, {
				cause: error,
			});
		}
	}
}
