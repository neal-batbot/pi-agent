import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { seedWikiRepository } from "@wiki-platform/pack-mcu-dsp";
import { GitWikiStore, WikiIndex } from "@wiki-platform/pages";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWikiReader } from "../src/server/wiki-reader.js";

/**
 * The one claim that makes the Wiki able to grow at all: a page written in one
 * turn is findable by the very next question, in the same session or a
 * different one. This exercises the real `GitWikiStore` and `WikiIndex` — the
 * same objects `bootstrap()` wires up — through the exact `createWikiReader`
 * function the platform uses, not a re-implementation of it.
 */

let scratch: string;
let wikiStore: GitWikiStore;
let wikiIndex: WikiIndex;

beforeEach(async () => {
	scratch = await mkdtemp(path.join(tmpdir(), "wiki-write-loop-"));
	const seed = seedWikiRepository(path.join(scratch, "wiki"));
	wikiStore = new GitWikiStore({ repositoryPath: seed.repositoryPath });
	wikiIndex = new WikiIndex();
	await wikiIndex.rebuildFrom(wikiStore);
});

afterEach(async () => {
	await rm(scratch, { recursive: true, force: true });
});

describe("the closed loop: write a page, then a fresh search finds it", () => {
	it("is not findable before it is written", () => {
		expect(wikiIndex.search("gizmotron flux capacitor timing")).toHaveLength(0);
	});

	it("becomes findable in the same process immediately after writePage resolves", async () => {
		const reader = createWikiReader(wikiStore, wikiIndex);

		await reader.writePage(
			"concept/gizmotron-flux-capacitor",
			{
				title: "Gizmotron flux capacitor timing",
				template: "concept",
				corpusRevision: "sha256:test",
				reviewScopes: [],
				sources: ["NS800RT102x_DevKit/datasheet.md"],
				updatedAt: "2026-07-25T00:00:00.000Z",
				extra: {},
			},
			"## Overview\n\nThe gizmotron flux capacitor requires exact timing.\n\n## Sources\n\n- a.md",
			"wiki: concept/gizmotron-flux-capacitor",
		);

		const hits = wikiIndex.search("gizmotron flux capacitor timing");
		expect(hits.length).toBeGreaterThan(0);
		expect(hits[0].pageId).toBe("concept/gizmotron-flux-capacitor");
	});

	it("is readable through a fresh reader built from the same store — the new-session case", async () => {
		const writer = createWikiReader(wikiStore, wikiIndex);
		await writer.writePage(
			"concept/gizmotron-flux-capacitor",
			{
				title: "Gizmotron flux capacitor timing",
				template: "concept",
				corpusRevision: "sha256:test",
				reviewScopes: [],
				sources: ["NS800RT102x_DevKit/datasheet.md"],
				updatedAt: "2026-07-25T00:00:00.000Z",
				extra: {},
			},
			"## Overview\n\nThe gizmotron flux capacitor requires exact timing.\n\n## Sources\n\n- a.md",
			"wiki: concept/gizmotron-flux-capacitor",
		);

		// A different session gets its own `WikiReader`, but shares the same
		// underlying store and index — this is the object graph `AgentHost.run`
		// builds fresh per turn.
		const freshReader = createWikiReader(wikiStore, wikiIndex);
		const hits = freshReader.search("flux capacitor timing");
		expect(hits[0]?.pageId).toBe("concept/gizmotron-flux-capacitor");

		const page = await freshReader.readPage("concept/gizmotron-flux-capacitor");
		expect(page.body).toContain("exact timing");
	});

	it("persists across a WikiIndex rebuilt from disk, not just the in-memory one that wrote it", async () => {
		const reader = createWikiReader(wikiStore, wikiIndex);
		await reader.writePage(
			"concept/gizmotron-flux-capacitor",
			{
				title: "Gizmotron flux capacitor timing",
				template: "concept",
				corpusRevision: "sha256:test",
				reviewScopes: [],
				sources: ["NS800RT102x_DevKit/datasheet.md"],
				updatedAt: "2026-07-25T00:00:00.000Z",
				extra: {},
			},
			"## Overview\n\nThe gizmotron flux capacitor requires exact timing.\n\n## Sources\n\n- a.md",
			"wiki: concept/gizmotron-flux-capacitor",
		);

		// Simulates a server restart: a brand new index, rebuilt only from what
		// git committed to disk.
		const rebuiltIndex = new WikiIndex();
		await rebuiltIndex.rebuildFrom(wikiStore);
		expect(rebuiltIndex.search("flux capacitor timing")[0]?.pageId).toBe("concept/gizmotron-flux-capacitor");
	});
});
