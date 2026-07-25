import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SKILL_PATH = ["..", "skills", "mcu-answer-workflow", "SKILL.md"];

let cached: string | undefined;

/**
 * The answer workflow, inlined into the system prompt.
 *
 * Pi's Skills use progressive disclosure: the model is told a skill exists and
 * reads it on demand with the `read` tool. Phase 1 disables `read` entirely, so
 * that mechanism has nothing to stand on and the skill has to be present from the
 * first token. `SKILL.md` stays the single source of the text — this module only
 * decides when it is delivered. Once a bounded pack-resource reader exists, this
 * reverts to real progressive disclosure with no change to the content.
 */
export function renderSystemPromptAppendix(): string {
	if (cached === undefined) {
		const skillFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ...SKILL_PATH);
		cached = stripFrontmatter(readFileSync(skillFile, "utf8"));
	}
	return cached;
}

function stripFrontmatter(content: string): string {
	const normalized = content.replace(/\r\n/g, "\n");
	if (!normalized.startsWith("---\n")) {
		return normalized.trim();
	}
	const end = normalized.indexOf("\n---", 3);
	return end === -1 ? normalized.trim() : normalized.slice(end + 4).trim();
}
