const CJK = /[㐀-鿿豈-﫿぀-ヿ]/;

/**
 * Tokenizer for mixed Chinese/English technical text.
 *
 * The corpus this platform was built for is Chinese datasheets alongside English
 * SDK identifiers, so neither a whitespace splitter nor a Unicode word segmenter
 * alone is enough. Latin runs are split on non-word characters and lowercased;
 * CJK runs are emitted as overlapping bigrams, which is the standard way to make
 * substring-shaped Chinese queries match without a dictionary segmenter.
 *
 * Identifiers keep their punctuation-delimited parts *and* the whole token, so
 * `ADC_Init` matches a query for `ADC`, `Init` or `ADC_Init`.
 */
export function tokenize(text: string): string[] {
	const tokens: string[] = [];
	for (const run of text.matchAll(/[\p{L}\p{N}_]+/gu)) {
		const value = run[0];
		if (CJK.test(value)) {
			tokens.push(...cjkBigrams(value));
			continue;
		}
		const lowered = value.toLowerCase();
		tokens.push(lowered);
		if (lowered.includes("_")) {
			tokens.push(...lowered.split("_").filter((part) => part.length > 0));
		}
		for (const part of splitCamelCase(value)) {
			if (part !== lowered) {
				tokens.push(part);
			}
		}
	}
	return tokens;
}

function cjkBigrams(value: string): string[] {
	const characters = [...value];
	if (characters.length === 1) {
		return characters;
	}
	const grams: string[] = [];
	for (let index = 0; index + 1 < characters.length; index += 1) {
		grams.push(characters[index] + characters[index + 1]);
	}
	return grams;
}

function splitCamelCase(value: string): string[] {
	return (value.match(/[A-Z]+(?![a-z])|[A-Z][a-z]+|[a-z]+|\d+/g) ?? []).map((part) => part.toLowerCase());
}
