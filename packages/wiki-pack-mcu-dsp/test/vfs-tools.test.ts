import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createWikiVfs } from "@wiki-platform/vfs";
import { beforeEach, describe, expect, it } from "vitest";
import { createMcuDspTools } from "../src/tools/index.js";

let corpusRoot: string;
let wikiRoot: string;

beforeEach(async () => {
	const scratch = await mkdtemp(path.join(tmpdir(), "wiki-pack-vfs-tools-"));
	corpusRoot = path.join(scratch, "corpus");
	wikiRoot = path.join(scratch, "wiki");
	await mkdir(path.join(corpusRoot, "NS800RT102x"), { recursive: true });
	await mkdir(path.join(wikiRoot, "pages"), { recursive: true });
	await writeFile(path.join(corpusRoot, "NS800RT102x", "manual.md"), "line one\nADC trigger\nline three\n", "utf8");
});

describe("MCU/DSP VFS tool surface", () => {
	it("exposes only bash, read, write and edit", async () => {
		const tools = createMcuDspTools(await createWikiVfs({ corpusRoot, wikiRoot }));

		expect(tools.map((tool) => tool.name).sort()).toEqual(["bash", "edit", "read", "write"]);
	});

	it("reads source text with line numbers and an offset window", async () => {
		const tools = createMcuDspTools(await createWikiVfs({ corpusRoot, wikiRoot }));
		const bash = tools.find((tool) => tool.name === "bash");
		const read = tools.find((tool) => tool.name === "read");

		await bash?.execute("bash-wiki-first", { command: "rg -n ADC /wiki/pages" }, undefined, undefined, {} as never);
		const result = await read?.execute(
			"read-1",
			{ path: "/corpus/NS800RT102x/manual.md", offset: 2, limit: 1 },
			undefined,
			undefined,
			{} as never,
		);

		expect(result?.content[0]).toMatchObject({ type: "text" });
		expect(result?.content[0]?.type === "text" ? result.content[0].text : "").toContain("2\tADC trigger");
		expect(result?.content[0]?.type === "text" ? result.content[0].text : "").toContain("offset=3");
	});

	it("writes and edits Wiki files without allowing corpus mutation", async () => {
		const vfs = await createWikiVfs({ corpusRoot, wikiRoot });
		const tools = createMcuDspTools(vfs);
		const write = tools.find((tool) => tool.name === "write");
		const edit = tools.find((tool) => tool.name === "edit");

		await write?.execute(
			"write-1",
			{
				path: "/wiki/pages/adc.md",
				content:
					"---\ntitle: ADC\ntemplate: concept\nsources: [/corpus/a.md:1]\n---\n## Overview\n\nADC draft\n\n## Sources\n\n- /corpus/a.md:1\n",
			},
			undefined,
			undefined,
			{} as never,
		);
		await edit?.execute(
			"edit-1",
			{ path: "/wiki/pages/adc.md", oldText: "draft", newText: "verified" },
			undefined,
			undefined,
			{} as never,
		);

		expect(await vfs.readText("/wiki/pages/adc.md")).toContain("ADC verified");
		await expect(
			write?.execute(
				"write-2",
				{ path: "/corpus/NS800RT102x/evil.md", content: "bad" },
				undefined,
				undefined,
				{} as never,
			),
		).rejects.toThrow(/EROFS|read-only/i);
	});

	it("normalizes a YAML sources list before writing the Wiki draft", async () => {
		const vfs = await createWikiVfs({ corpusRoot, wikiRoot });
		const tools = createMcuDspTools(vfs);
		const write = tools.find((tool) => tool.name === "write");

		await write?.execute(
			"write-yaml-sources",
			{
				path: "/wiki/pages/adc.md",
				content:
					"---\ntitle: ADC\ntemplate: concept\nsources:\n  - /corpus/NS800RT102x/manual.md:2\n  - /corpus/NS800RT102x/manual.md:3\n---\n## Overview\n\nADC\n\n## Sources\n\n- /corpus/NS800RT102x/manual.md:2-3\n",
			},
			undefined,
			undefined,
			{} as never,
		);

		expect(await vfs.readText("/wiki/pages/adc.md")).toContain(
			"sources: [/corpus/NS800RT102x/manual.md:2, /corpus/NS800RT102x/manual.md:3]",
		);
	});

	it("supplies canonical structural sections without discarding the draft body", async () => {
		const vfs = await createWikiVfs({ corpusRoot, wikiRoot });
		const tools = createMcuDspTools(vfs);
		const write = tools.find((tool) => tool.name === "write");

		await write?.execute(
			"write-localized-sections",
			{
				path: "/wiki/pages/adc.md",
				content:
					"---\ntitle: ADC\ntemplate: concept\nsources: [/corpus/NS800RT102x/manual.md:2]\n---\n## 配置说明\n\n保留这段已验证正文。\n",
			},
			undefined,
			undefined,
			{} as never,
		);

		const content = await vfs.readText("/wiki/pages/adc.md");
		expect(content).toContain("## Overview\n\n## 配置说明\n\n保留这段已验证正文。");
		expect(content).toContain("## Sources\n\n- /corpus/NS800RT102x/manual.md:2");
	});

	it("rejects a Wiki draft whose sources cannot be published", async () => {
		const tools = createMcuDspTools(await createWikiVfs({ corpusRoot, wikiRoot }));
		const write = tools.find((tool) => tool.name === "write");

		await expect(
			write?.execute(
				"write-invalid",
				{
					path: "/wiki/pages/adc.md",
					content: "---\ntitle: ADC\ntemplate: concept\nsources: /corpus/a.md:1\n---\n## 概述\n",
				},
				undefined,
				undefined,
				{} as never,
			),
		).rejects.toThrow(/inline bracketed list/i);
	});

	it("requires one Wiki consultation before corpus investigation", async () => {
		const tools = createMcuDspTools(await createWikiVfs({ corpusRoot, wikiRoot }));
		const bash = tools.find((tool) => tool.name === "bash");

		await expect(
			bash?.execute(
				"bash-corpus-first",
				{ command: "rg -n ADC /corpus/NS800RT102x" },
				undefined,
				undefined,
				{} as never,
			),
		).rejects.toThrow(/\[WIKI_FIRST\]/);
		await bash?.execute("bash-wiki", { command: "rg -n ADC /wiki/pages" }, undefined, undefined, {} as never);
		await expect(
			bash?.execute(
				"bash-corpus-after-wiki",
				{ command: "rg -n ADC /corpus/NS800RT102x" },
				undefined,
				undefined,
				{} as never,
			),
		).resolves.toBeDefined();
	});

	it("rejects an invalid page id during the write call", async () => {
		const tools = createMcuDspTools(await createWikiVfs({ corpusRoot, wikiRoot }));
		const write = tools.find((tool) => tool.name === "write");

		await expect(
			write?.execute(
				"write-uppercase",
				{
					path: "/wiki/pages/NS800RT102x/adc.md",
					content:
						"---\npageId: NS800RT102x/adc\ntitle: ADC\ntemplate: concept\nsources: [/corpus/a.md:1]\n---\n## Overview\n\nADC\n\n## Sources\n\n- /corpus/a.md:1\n",
				},
				undefined,
				undefined,
				{} as never,
			),
		).rejects.toThrow(/invalid.*lowercase/i);
	});

	it("reserves the end of a turn for Wiki writeback and the final answer", async () => {
		let now = 1_000;
		const vfs = await createWikiVfs({ corpusRoot, wikiRoot });
		const tools = createMcuDspTools(vfs, { now: () => now });
		const bash = tools.find((tool) => tool.name === "bash");
		const read = tools.find((tool) => tool.name === "read");
		const write = tools.find((tool) => tool.name === "write");

		await bash?.execute("bash-wiki", { command: "rg -n ADC /wiki/pages" }, undefined, undefined, {} as never);
		await bash?.execute("bash-open", { command: "rg -n ADC /corpus/NS800RT102x" }, undefined, undefined, {} as never);
		now += 75_000;

		await expect(
			read?.execute("read-closed", { path: "/corpus/NS800RT102x/manual.md" }, undefined, undefined, {} as never),
		).rejects.toThrow(/\[CLOSING_PHASE\]/);
		await write?.execute(
			"write-closing",
			{
				path: "/wiki/pages/adc.md",
				content:
					"---\ntitle: ADC\ntemplate: concept\nsources: [/corpus/NS800RT102x/manual.md:2]\n---\n## Overview\n\nADC\n\n## Sources\n\n- /corpus/NS800RT102x/manual.md:2\n",
			},
			undefined,
			undefined,
			{} as never,
		);

		expect(await vfs.readText("/wiki/pages/adc.md")).toContain("## Overview");
	});
});
