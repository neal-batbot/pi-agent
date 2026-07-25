import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type GoldenSet, goldenSetValidator } from "./case.js";

export * from "./case.js";
export * from "./score.js";

export function goldenSetPath(): string {
	return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "eval", "golden", "cases.json");
}

/** Loads and validates the golden set. Throws rather than scoring against a malformed set. */
export function loadGoldenSet(file = goldenSetPath()): GoldenSet {
	return goldenSetValidator.parse(JSON.parse(readFileSync(file, "utf8")));
}
