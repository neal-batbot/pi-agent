import type { WikiPageFrontmatter } from "./types.js";
import { WikiPageError } from "./types.js";

const DELIMITER = "---";

/** Keys the platform reads directly; everything else lands in `extra`. */
const KNOWN_KEYS = new Set([
	"pageId",
	"title",
	"template",
	"target",
	"corpusRevision",
	"reviewScopes",
	"sources",
	"updatedAt",
]);

/**
 * A deliberately tiny frontmatter reader.
 *
 * Wiki pages are written by the Maintainer Agent and validated by lint, so the
 * frontmatter grammar is fixed and small: `key: value` and `key: [a, b]`. Pulling
 * in a full YAML parser would accept far more than the schema allows and would put
 * a parser with a history of surprises in front of AI-authored content.
 */
export function parseFrontmatter(content: string): { frontmatter: WikiPageFrontmatter; body: string } {
	const normalized = content.replace(/\r\n/g, "\n");
	if (!normalized.startsWith(`${DELIMITER}\n`)) {
		throw new WikiPageError("PAGE_INVALID", "Page must start with a --- frontmatter block");
	}
	const end = normalized.indexOf(`\n${DELIMITER}`, DELIMITER.length);
	if (end === -1) {
		throw new WikiPageError("PAGE_INVALID", "Frontmatter block is not terminated by ---");
	}

	const raw = normalized.slice(DELIMITER.length + 1, end);
	const body = normalized.slice(end + DELIMITER.length + 1).replace(/^\n+/, "");
	const fields = new Map<string, string>();

	for (const line of raw.split("\n")) {
		if (line.trim() === "" || line.trimStart().startsWith("#")) {
			continue;
		}
		const separator = line.indexOf(":");
		if (separator === -1) {
			throw new WikiPageError("PAGE_INVALID", `Frontmatter line is not "key: value": ${line}`);
		}
		fields.set(line.slice(0, separator).trim(), line.slice(separator + 1).trim());
	}

	const extra: Record<string, string> = {};
	for (const [key, value] of fields) {
		if (!KNOWN_KEYS.has(key)) {
			extra[key] = value;
		}
	}

	const frontmatter: WikiPageFrontmatter = {
		pageId: required(fields, "pageId"),
		title: required(fields, "title"),
		template: required(fields, "template"),
		target: fields.get("target") || undefined,
		corpusRevision: required(fields, "corpusRevision"),
		reviewScopes: parseList(fields.get("reviewScopes")),
		sources: parseList(fields.get("sources")),
		updatedAt: required(fields, "updatedAt"),
		extra,
	};

	return { frontmatter, body };
}

export function serializeFrontmatter(frontmatter: WikiPageFrontmatter, body: string): string {
	const lines = [
		`pageId: ${frontmatter.pageId}`,
		`title: ${frontmatter.title}`,
		`template: ${frontmatter.template}`,
		...(frontmatter.target ? [`target: ${frontmatter.target}`] : []),
		`corpusRevision: ${frontmatter.corpusRevision}`,
		`reviewScopes: [${frontmatter.reviewScopes.join(", ")}]`,
		`sources: [${frontmatter.sources.join(", ")}]`,
		`updatedAt: ${frontmatter.updatedAt}`,
		...Object.entries(frontmatter.extra).map(([key, value]) => `${key}: ${value}`),
	];
	return `${DELIMITER}\n${lines.join("\n")}\n${DELIMITER}\n\n${body.replace(/^\n+/, "")}`;
}

function required(fields: Map<string, string>, key: string): string {
	const value = fields.get(key);
	if (!value) {
		throw new WikiPageError("PAGE_INVALID", `Frontmatter is missing required key "${key}"`);
	}
	return value;
}

function parseList(value: string | undefined): string[] {
	if (!value) {
		return [];
	}
	return value
		.replace(/^\[/, "")
		.replace(/\]$/, "")
		.split(",")
		.map((item) => item.trim())
		.filter((item) => item.length > 0);
}

export interface TemplateRule {
	readonly id: string;
	readonly requiredFrontmatter: readonly string[];
	readonly requiredSections: readonly string[];
}

export interface FrontmatterProblem {
	readonly code: "MISSING_FRONTMATTER_KEY" | "MISSING_SECTION" | "UNKNOWN_TEMPLATE";
	readonly message: string;
}

/**
 * Checks a page against its Domain Pack template. Run at publication time so an
 * accepted proposal cannot introduce a page the pack's own rules reject.
 */
export function checkAgainstTemplate(
	page: { frontmatter: WikiPageFrontmatter; body: string },
	templates: readonly TemplateRule[],
): FrontmatterProblem[] {
	const template = templates.find((candidate) => candidate.id === page.frontmatter.template);
	if (!template) {
		return [
			{
				code: "UNKNOWN_TEMPLATE",
				message: `Template "${page.frontmatter.template}" is not declared by the active Domain Pack`,
			},
		];
	}

	const problems: FrontmatterProblem[] = [];
	const present = new Set([
		...Object.keys(page.frontmatter).filter((key) => key !== "extra"),
		...Object.keys(page.frontmatter.extra),
	]);

	for (const key of template.requiredFrontmatter) {
		if (!present.has(key)) {
			problems.push({
				code: "MISSING_FRONTMATTER_KEY",
				message: `Template "${template.id}" requires frontmatter key "${key}"`,
			});
		}
	}

	const headings = new Set([...page.body.matchAll(/^#{1,6}\s+(.+?)\s*$/gm)].map((match) => match[1].trim()));
	for (const section of template.requiredSections) {
		if (!headings.has(section)) {
			problems.push({
				code: "MISSING_SECTION",
				message: `Template "${template.id}" requires a "${section}" section`,
			});
		}
	}

	return problems;
}
