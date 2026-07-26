import { createHash } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CORPUS_REVISION_INPUTS, computeCorpusRevision } from "../src/index.js";

describe("computeCorpusRevision", () => {
	it("matches the previous retrieval projection's ordered JSONL digest", async () => {
		const corpusRoot = await mkdtemp(path.join(tmpdir(), "wiki-corpus-revision-"));
		const modelCorpus = path.join(corpusRoot, "model_corpus");
		await mkdir(modelCorpus);
		const digest = createHash("sha256");
		for (const [index, name] of CORPUS_REVISION_INPUTS.entries()) {
			const fileName = `${name}.jsonl`;
			const content = `${index}:${name}\n`;
			await writeFile(path.join(modelCorpus, fileName), content, "utf8");
			digest.update(fileName);
			digest.update(content);
		}

		await expect(computeCorpusRevision(corpusRoot)).resolves.toBe(`sha256:${digest.digest("hex")}`);
	});

	it("fails when a revision input is missing", async () => {
		const corpusRoot = await mkdtemp(path.join(tmpdir(), "wiki-corpus-revision-"));
		await mkdir(path.join(corpusRoot, "model_corpus"));

		await expect(computeCorpusRevision(corpusRoot)).rejects.toThrow(/sources\.jsonl/);
	});
});
