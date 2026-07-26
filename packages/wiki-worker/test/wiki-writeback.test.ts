import { execFile } from "node:child_process";
import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { seedWikiRepository } from "@wiki-platform/pack-mcu-dsp";
import { GitWikiStore, WikiIndex } from "@wiki-platform/pages";
import { createWikiVfs } from "@wiki-platform/vfs";
import { beforeEach, describe, expect, it } from "vitest";
import { publishWikiChanges } from "../src/wiki-writeback.js";

const run = promisify(execFile);
let scratch: string;
let corpusRoot: string;
let wikiRoot: string;
let wikiStore: GitWikiStore;
let wikiIndex: WikiIndex;

beforeEach(async () => {
	scratch = await mkdtemp(path.join(tmpdir(), "wiki-writeback-"));
	corpusRoot = path.join(scratch, "corpus");
	wikiRoot = path.join(scratch, "wiki");
	await mkdir(corpusRoot);
	seedWikiRepository(wikiRoot);
	wikiStore = new GitWikiStore({ repositoryPath: wikiRoot });
	wikiIndex = new WikiIndex();
	await wikiIndex.rebuildFrom(wikiStore);
});

describe("publishWikiChanges", () => {
	it("commits a VFS Wiki draft with platform-owned provenance and rebuilds the index", async () => {
		const vfs = await createWikiVfs({ corpusRoot, wikiRoot });
		vfs.startObserving();
		await vfs.writeText(
			"/wiki/pages/peripheral/adc-trigger.md",
			[
				"---",
				"pageId: peripheral/adc-trigger",
				"title: ADC trigger",
				"template: concept",
				"corpusRevision: model-must-not-control-this",
				"updatedAt: model-must-not-control-this",
				"sources: [/corpus/NS800RT102x/manual.md:10-20]",
				"---",
				"",
				"## Overview",
				"",
				"ADC verified text.",
				"",
				"## Sources",
				"",
				"- /corpus/NS800RT102x/manual.md:10-20",
				"",
				"## 未验证",
				"",
				"- 无",
			].join("\n"),
		);

		const result = await publishWikiChanges({
			vfs,
			observations: vfs.stopObserving(),
			wikiStore,
			wikiIndex,
			corpusRevision: "sha256:trusted",
			now: () => "2026-07-26T00:00:00.000Z",
		});

		expect(result).toEqual({ committedPageIds: ["peripheral/adc-trigger"], deletedPageIds: [] });
		const page = await wikiStore.readPage("peripheral/adc-trigger");
		expect(page.frontmatter.corpusRevision).toBe("sha256:trusted");
		expect(page.frontmatter.updatedAt).toBe("2026-07-26T00:00:00.000Z");
		expect(page.frontmatter.sources).toEqual(["/corpus/NS800RT102x/manual.md:10-20"]);
		expect(wikiIndex.search("ADC verified")).toContainEqual(
			expect.objectContaining({ pageId: "peripheral/adc-trigger" }),
		);
		const { stdout } = await run("git", ["-C", wikiRoot, "log", "-1", "--pretty=%s"]);
		expect(stdout).toContain("sha256:trusted");
	});

	it("rejects writes outside the publishable pages tree", async () => {
		const vfs = await createWikiVfs({ corpusRoot, wikiRoot });
		vfs.startObserving();
		await vfs.writeText("/wiki/private.txt", "not publishable");

		await expect(
			publishWikiChanges({
				vfs,
				observations: vfs.stopObserving(),
				wikiStore,
				wikiIndex,
				corpusRevision: "sha256:trusted",
			}),
		).rejects.toThrow(/outside \/wiki\/pages/i);
	});

	it("publishes a page removed through the overlay", async () => {
		const vfs = await createWikiVfs({ corpusRoot, wikiRoot });
		vfs.startObserving();
		await vfs.exec("rm /wiki/pages/glossary.md");

		const result = await publishWikiChanges({
			vfs,
			observations: vfs.stopObserving(),
			wikiStore,
			wikiIndex,
			corpusRevision: "sha256:trusted",
		});

		expect(result.deletedPageIds).toEqual(["glossary"]);
		expect(await wikiStore.listPageIds()).not.toContain("glossary");
		expect(wikiIndex.search("glossary")).not.toContainEqual(expect.objectContaining({ pageId: "glossary" }));
	});
});

describe("collect and commit as separate phases", () => {
	it("collect validates without committing; commit publishes later without the VFS", async () => {
		const { collectWikiChanges, commitWikiChanges } = await import("../src/wiki-writeback.js");
		const vfs = await createWikiVfs({ corpusRoot, wikiRoot });
		vfs.startObserving();
		await vfs.writeText(
			"/wiki/pages/concept/deferred.md",
			[
				"---",
				"pageId: concept/deferred",
				"title: Deferred commit",
				"template: concept",
				"sources: [/corpus/manual.md:1-2]",
				"---",
				"",
				"## Overview",
				"",
				"Committed after the turn.",
				"",
				"## Sources",
				"",
				"- /corpus/manual.md:1-2",
				"",
				"## 未验证",
				"",
				"- 无",
			].join("\n"),
		);

		const changes = await collectWikiChanges({
			vfs,
			observations: vfs.stopObserving(),
			wikiStore,
			corpusRevision: "sha256:trusted",
			now: () => "2026-07-26T00:00:00.000Z",
		});

		expect(changes.drafts.map((draft) => draft.pageId)).toEqual(["concept/deferred"]);
		await expect(wikiStore.readPage("concept/deferred")).rejects.toThrow();

		const result = await commitWikiChanges({
			changes,
			wikiStore,
			wikiIndex,
			corpusRevision: "sha256:trusted",
		});

		expect(result.committedPageIds).toEqual(["concept/deferred"]);
		const page = await wikiStore.readPage("concept/deferred");
		expect(page.frontmatter.corpusRevision).toBe("sha256:trusted");
		expect(wikiIndex.search("Committed after")).toContainEqual(
			expect.objectContaining({ pageId: "concept/deferred" }),
		);
	});
});
