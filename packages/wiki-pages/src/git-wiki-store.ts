import { execFile } from "node:child_process";
import { mkdir, readdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { parseFrontmatter, serializeFrontmatter } from "./frontmatter.js";
import { type WikiPage, WikiPageError, type WikiPageFrontmatter, type WikiRevisionRef } from "./types.js";

const run = promisify(execFile);

const PAGE_ID_PATTERN = /^[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)*$/;

export function isValidWikiPageId(pageId: string): boolean {
	return PAGE_ID_PATTERN.test(pageId);
}

export interface GitWikiStoreOptions {
	/** Working tree of the Published Wiki repository. */
	readonly repositoryPath: string;
	readonly gitBinary?: string;
}

/**
 * Read and write access to the Published Wiki.
 *
 * The Wiki is a Git repository because publication history has to be auditable
 * and a published claim has to remain readable at the revision it was published
 * at — an answer citing a page must be able to show the page as it was. Git gives
 * that for free; a database table would need it rebuilt.
 *
 * Writes go straight to `main`: every session in this Phase runs in the same
 * Node process, so a single in-process mutex is enough to serialize the
 * write-then-commit sequence without a git worktree per session. `writePage`
 * accepts a full frontmatter object rather than individual fields because the
 * corpus revision and timestamp it must carry come from the host (the
 * platform's clock and pinned revision), not from the model composing the page
 * — the same reasoning that keeps a citation's fields out of the model's hands.
 */
export class GitWikiStore {
	private readonly repositoryPath: string;
	private readonly gitBinary: string;
	private writeQueue: Promise<unknown> = Promise.resolve();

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

	/**
	 * Writes a page and commits it to `main`.
	 *
	 * Queued behind any write already in flight: two sessions committing at once
	 * would otherwise race on the same working tree and index file. The queue is
	 * per-process, which is sufficient because every Knowledge Session in Phase 1
	 * runs inside this one Node process.
	 */
	async writePage(
		pageId: string,
		frontmatter: Omit<WikiPageFrontmatter, "pageId">,
		body: string,
		commitMessage: string,
	): Promise<WikiRevisionRef> {
		const task = this.writeQueue.then(() => this.writePageNow(pageId, frontmatter, body, commitMessage));
		// A failed write must not wedge the queue for every write behind it.
		this.writeQueue = task.catch(() => undefined);
		return task;
	}

	/** Removes one page and records the deletion in the same serialized history. */
	async deletePage(pageId: string, commitMessage: string): Promise<WikiRevisionRef> {
		const task = this.writeQueue.then(() => this.deletePageNow(pageId, commitMessage));
		this.writeQueue = task.catch(() => undefined);
		return task;
	}

	private async writePageNow(
		pageId: string,
		frontmatter: Omit<WikiPageFrontmatter, "pageId">,
		body: string,
		commitMessage: string,
	): Promise<WikiRevisionRef> {
		const relativePath = this.pathForPageId(pageId);
		const content = serializeFrontmatter({ ...frontmatter, pageId }, body);
		const absolutePath = path.join(this.repositoryPath, relativePath);
		await mkdir(path.dirname(absolutePath), { recursive: true });
		await writeFile(absolutePath, content, "utf8");
		await this.git(["add", "--", relativePath]);
		await this.git([
			"-c",
			"user.name=Wiki Platform",
			"-c",
			"user.email=wiki-platform@localhost",
			"commit",
			"--quiet",
			"-m",
			commitMessage,
			"--",
			relativePath,
		]);
		return this.currentRevision();
	}

	private async deletePageNow(pageId: string, commitMessage: string): Promise<WikiRevisionRef> {
		const relativePath = this.pathForPageId(pageId);
		await unlink(path.join(this.repositoryPath, relativePath));
		await this.git(["add", "--", relativePath]);
		await this.git([
			"-c",
			"user.name=Wiki Platform",
			"-c",
			"user.email=wiki-platform@localhost",
			"commit",
			"--quiet",
			"-m",
			commitMessage,
			"--",
			relativePath,
		]);
		return this.currentRevision();
	}

	/** Rejects a page id that could escape the `pages/` directory. */
	private pathForPageId(pageId: string): string {
		if (!isValidWikiPageId(pageId)) {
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
		// Scrubbed for the same reason as the Wiki Seed's git helper: if this process
		// was started from inside a git hook, GIT_DIR points at the *calling*
		// repository, and a `commit` here would land in the wrong history.
		const env = { ...process.env };
		for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_COMMON_DIR"]) {
			delete env[key];
		}
		try {
			const { stdout } = await run(this.gitBinary, ["-C", this.repositoryPath, ...args], {
				maxBuffer: 8 * 1024 * 1024,
				env,
			});
			return stdout;
		} catch (error) {
			throw new WikiPageError("REPOSITORY_UNAVAILABLE", `git ${args[0]} failed in ${this.repositoryPath}`, {
				cause: error,
			});
		}
	}
}
