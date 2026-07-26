import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GitWikiStore } from "../src/git-wiki-store.js";
import type { WikiPageFrontmatter } from "../src/types.js";

const run = promisify(execFile);

let scratch: string;
let store: GitWikiStore;

beforeEach(async () => {
	scratch = await mkdtemp(path.join(tmpdir(), "wiki-store-"));
	await run("git", ["-C", scratch, "init", "--quiet", "--initial-branch=main"]);
	await run("git", [
		"-C",
		scratch,
		"-c",
		"user.name=Test",
		"-c",
		"user.email=test@localhost",
		"commit",
		"--quiet",
		"--allow-empty",
		"-m",
		"init",
	]);
	store = new GitWikiStore({ repositoryPath: scratch });
});

afterEach(async () => {
	await rm(scratch, { recursive: true, force: true });
});

function frontmatter(
	overrides: Partial<Omit<WikiPageFrontmatter, "pageId">> = {},
): Omit<WikiPageFrontmatter, "pageId"> {
	return {
		title: "ADC overview",
		template: "concept",
		corpusRevision: "sha256:test",
		reviewScopes: [],
		sources: ["NS800RT102x_DevKit/datasheet.md"],
		updatedAt: "2026-07-25T00:00:00.000Z",
		extra: {},
		...overrides,
	};
}

describe("GitWikiStore.writePage", () => {
	it("writes a page that readPage can then read back", async () => {
		await store.writePage(
			"concept/adc",
			frontmatter(),
			"## Overview\n\nThe ADC converts analog inputs.",
			"wiki: concept/adc",
		);

		const page = await store.readPage("concept/adc");
		expect(page.frontmatter.title).toBe("ADC overview");
		expect(page.body).toContain("The ADC converts analog inputs.");
	});

	it("commits the write, advancing the current revision", async () => {
		const before = await store.currentRevision();
		const after = await store.writePage("concept/adc", frontmatter(), "## Overview\n\nBody.", "wiki: concept/adc");
		expect(after.commit).not.toBe(before.commit);

		const current = await store.currentRevision();
		expect(current.commit).toBe(after.commit);
	});

	it("makes the new page appear in listPageIds", async () => {
		await store.writePage("concept/adc", frontmatter(), "## Overview\n\nBody.", "wiki: concept/adc");
		expect(await store.listPageIds()).toContain("concept/adc");
	});

	it("updates an existing page in place rather than duplicating it", async () => {
		await store.writePage("concept/adc", frontmatter(), "## Overview\n\nFirst version.", "wiki: concept/adc v1");
		await store.writePage(
			"concept/adc",
			frontmatter({ updatedAt: "2026-07-26T00:00:00.000Z" }),
			"## Overview\n\nSecond version.",
			"wiki: concept/adc v2",
		);

		const ids = await store.listPageIds();
		expect(ids.filter((id) => id === "concept/adc")).toHaveLength(1);

		const page = await store.readPage("concept/adc");
		expect(page.body).toContain("Second version.");
		expect(page.body).not.toContain("First version.");
	});

	it("rejects a page id that could escape the pages/ directory", async () => {
		await expect(store.writePage("../../etc/passwd", frontmatter(), "body", "msg")).rejects.toThrow(
			/not a valid page id/,
		);
	});

	it("serializes concurrent writes rather than racing on the working tree", async () => {
		const writes = Array.from({ length: 8 }, (_, index) =>
			store.writePage(
				`concept/page-${index}`,
				frontmatter(),
				`## Overview\n\nPage ${index}.`,
				`wiki: page-${index}`,
			),
		);
		await Promise.all(writes);

		const ids = await store.listPageIds();
		for (let index = 0; index < 8; index += 1) {
			expect(ids).toContain(`concept/page-${index}`);
		}

		// Serialized, so each write got its own commit — no lost updates.
		const log = await run("git", ["-C", scratch, "log", "--oneline"]);
		expect(log.stdout.trim().split("\n")).toHaveLength(9); // 8 writes + the initial empty commit
	});

	it("does not wedge the write queue when one write fails", async () => {
		await expect(store.writePage("../escape", frontmatter(), "body", "msg")).rejects.toThrow();

		// A later, valid write must still go through.
		await store.writePage("concept/adc", frontmatter(), "## Overview\n\nBody.", "wiki: concept/adc");
		expect(await store.listPageIds()).toContain("concept/adc");
	});
});

describe("GitWikiStore.deletePage", () => {
	it("removes and commits an existing page", async () => {
		await store.writePage("concept/adc", frontmatter(), "## Overview\n\nBody.", "wiki: concept/adc");
		const before = await store.currentRevision();

		const after = await store.deletePage("concept/adc", "wiki: remove concept/adc");

		expect(after.commit).not.toBe(before.commit);
		expect(await store.listPageIds()).not.toContain("concept/adc");
		await expect(store.readPage("concept/adc")).rejects.toThrow();
	});
});
