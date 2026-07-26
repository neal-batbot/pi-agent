import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { access } from "node:fs/promises";
import path from "node:path";

export const CORPUS_REVISION_INPUTS = [
	"sources",
	"sections",
	"glossary",
	"registers",
	"code_symbols",
	"examples",
	"models",
] as const;

/**
 * Computes the same corpus identity the removed retrieval projection used.
 *
 * Keeping the byte-for-byte algorithm means existing page provenance remains
 * comparable after the Python service disappears.
 */
export async function computeCorpusRevision(corpusRoot: string): Promise<string> {
	const digest = createHash("sha256");
	for (const name of CORPUS_REVISION_INPUTS) {
		const fileName = `${name}.jsonl`;
		const filePath = path.join(corpusRoot, "model_corpus", fileName);
		try {
			await access(filePath);
		} catch {
			throw new Error(`Missing corpus revision input: ${filePath}`);
		}
		digest.update(fileName);
		await new Promise<void>((resolve, reject) => {
			const stream = createReadStream(filePath);
			stream.on("data", (chunk) => digest.update(chunk));
			stream.on("error", reject);
			stream.on("end", resolve);
		});
	}
	return `sha256:${digest.digest("hex")}`;
}
