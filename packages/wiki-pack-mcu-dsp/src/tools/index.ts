import path from "node:path";
import { defineTool } from "@earendil-works/pi-coding-agent";
import { KNOWLEDGE_TOOL_NAMES } from "@wiki-platform/contracts";
import { isValidWikiPageId } from "@wiki-platform/pages";
import type { WikiVfs } from "@wiki-platform/vfs";
import { Type } from "typebox";

const bashParameters = Type.Object({
	command: Type.String({ description: "Bash command to execute inside the virtual /corpus and /wiki repository" }),
	timeout: Type.Optional(Type.Number({ minimum: 0.1, maximum: 120, description: "Timeout in seconds" })),
});

const readParameters = Type.Object({
	path: Type.String({ description: "Virtual path to read, normally below /corpus or /wiki" }),
	offset: Type.Optional(Type.Integer({ minimum: 1, description: "First line to return, 1-indexed" })),
	limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 5000, description: "Maximum lines to return" })),
});

const writeParameters = Type.Object({
	path: Type.String({ description: "Virtual path to write. Published knowledge belongs below /wiki/pages" }),
	content: Type.String({ description: "Complete file content" }),
});

const editParameters = Type.Object({
	path: Type.String({ description: "Virtual path to edit" }),
	oldText: Type.String({ minLength: 1, description: "Exact text that must occur exactly once" }),
	newText: Type.String({ description: "Replacement text" }),
});

const INVESTIGATION_WINDOW_MS = 75_000;

export interface McuDspToolOptions {
	readonly now?: () => number;
}

export function createMcuDspTools(vfs: WikiVfs, options: McuDspToolOptions = {}) {
	const now = options.now ?? Date.now;
	let investigationStartedAt: number | undefined;
	let wikiConsulted = false;
	const assertInvestigationOpen = () => {
		investigationStartedAt ??= now();
		if (now() - investigationStartedAt >= INVESTIGATION_WINDOW_MS) {
			throw new Error(
				"[CLOSING_PHASE] Investigation time is over. Do not search or read more corpus files. " +
					"Write the verified findings and explicit gaps to /wiki/pages now, then answer the user.",
			);
		}
	};
	const tools = [
		defineTool({
			name: "bash",
			label: "bash",
			description:
				"Execute shell commands inside a sandboxed virtual repository. /corpus contains immutable source material; " +
				"/wiki contains writable synthesized pages; /uploads (when present) contains files the user attached to " +
				"this session, read-only. Use rg, find, sed, awk, cat, head, tail, wc, sort and jq. " +
				"There is no host filesystem, subprocess access, network access, Python or JavaScript execution.",
			promptSnippet: "Search and inspect the virtual corpus with rg, find, sed, awk and related shell tools",
			parameters: bashParameters,
			async execute(_toolCallId, params, signal) {
				const consultsWiki = /(?:^|[\s"'(])\/wiki(?:\/|[\s"'$)]|$)/.test(params.command);
				if (consultsWiki) {
					wikiConsulted = true;
				}
				if (!wikiConsulted && /(?:^|[\s"'(])\/corpus(?:\/|[\s"'$)]|$)/.test(params.command)) {
					throw new Error(
						"[WIKI_FIRST] Search /wiki/pages for the user's identifiers before investigating /corpus. " +
							"Run one precise Wiki search now; continue to the matching corpus family only if it is insufficient.",
					);
				}
				assertInvestigationOpen();
				const timeoutSignal = params.timeout ? AbortSignal.timeout(params.timeout * 1000) : undefined;
				const combinedSignal =
					signal && timeoutSignal ? AbortSignal.any([signal, timeoutSignal]) : (signal ?? timeoutSignal);
				const result = await vfs.exec(params.command, combinedSignal ? { signal: combinedSignal } : undefined);
				const output = [result.stdout, result.stderr].filter((part) => part.length > 0).join("\n");
				return {
					content: [{ type: "text", text: output || `(command exited ${result.exitCode} with no output)` }],
					details: { exitCode: result.exitCode },
				};
			},
		}),
		defineTool({
			name: "read",
			label: "read",
			description:
				"Read a text file from the virtual repository with stable 1-indexed line numbers. " +
				"Covers /corpus, /wiki and the user's /uploads attachments. Use offset and limit to move through large files.",
			promptSnippet: "Read a virtual corpus or Wiki file with line numbers",
			parameters: readParameters,
			async execute(_toolCallId, params) {
				const virtualPath = vfs.resolvePath("/", params.path);
				if (virtualPath === "/wiki" || virtualPath.startsWith("/wiki/")) {
					wikiConsulted = true;
				}
				if (virtualPath === "/corpus" || virtualPath.startsWith("/corpus/")) {
					if (!wikiConsulted) {
						throw new Error(
							"[WIKI_FIRST] Search or read /wiki/pages before reading corpus files. " +
								"Continue to the matching corpus family only if the Wiki is insufficient.",
						);
					}
					assertInvestigationOpen();
				}
				const content = await vfs.readText(virtualPath);
				const lines = content.replace(/\r\n/g, "\n").split("\n");
				const start = (params.offset ?? 1) - 1;
				if (start >= lines.length) {
					throw new Error(`Offset ${params.offset} is beyond end of file (${lines.length} lines total)`);
				}
				const selected = lines.slice(start, start + (params.limit ?? 2000));
				const rendered = selected.map((line, index) => `${start + index + 1}\t${line}`).join("\n");
				const nextLine = start + selected.length + 1;
				const suffix =
					nextLine <= lines.length
						? `\n\n[${lines.length - nextLine + 1} more lines. Continue at offset=${nextLine}.]`
						: "";
				return { content: [{ type: "text", text: `${rendered}${suffix}` }], details: { totalLines: lines.length } };
			},
		}),
		defineTool({
			name: "write",
			label: "write",
			description:
				"Write a complete text file in the virtual repository. Write durable knowledge below /wiki/pages; " +
				"/corpus is structurally read-only.",
			promptSnippet: "Write a Wiki page below /wiki/pages",
			parameters: writeParameters,
			async execute(_toolCallId, params) {
				const virtualPath = vfs.resolvePath("/", params.path);
				const content = preparePublishableDraft(virtualPath, params.content);
				await vfs.mkdir(path.posix.dirname(virtualPath));
				await vfs.writeText(virtualPath, content);
				return {
					content: [{ type: "text", text: `Wrote ${Buffer.byteLength(content)} bytes to ${virtualPath}` }],
					details: {},
				};
			},
		}),
		defineTool({
			name: "edit",
			label: "edit",
			description:
				"Edit one virtual text file by replacing exact text. oldText must occur exactly once. " +
				"/corpus remains structurally read-only.",
			promptSnippet: "Make an exact replacement in a Wiki page",
			parameters: editParameters,
			async execute(_toolCallId, params) {
				const virtualPath = vfs.resolvePath("/", params.path);
				const content = await vfs.readText(virtualPath);
				const first = content.indexOf(params.oldText);
				if (first === -1) {
					throw new Error(`oldText was not found in ${virtualPath}`);
				}
				if (content.indexOf(params.oldText, first + params.oldText.length) !== -1) {
					throw new Error(`oldText occurs more than once in ${virtualPath}; include more surrounding text`);
				}
				const edited = `${content.slice(0, first)}${params.newText}${content.slice(first + params.oldText.length)}`;
				await vfs.writeText(virtualPath, preparePublishableDraft(virtualPath, edited));
				return { content: [{ type: "text", text: `Replaced one block in ${virtualPath}` }], details: {} };
			},
		}),
	];

	const names = tools.map((tool) => tool.name).sort();
	const expected = [...KNOWLEDGE_TOOL_NAMES].sort();
	if (names.join(",") !== expected.join(",")) {
		throw new Error(
			`Domain Pack tool surface [${names.join(", ")}] does not match the platform contract [${expected.join(", ")}]`,
		);
	}
	return tools;
}

function preparePublishableDraft(virtualPath: string, content: string): string {
	if (!virtualPath.startsWith("/wiki/pages/") || !virtualPath.endsWith(".md")) {
		return content;
	}
	const pageId = virtualPath.slice("/wiki/pages/".length, -".md".length);
	if (!isValidWikiPageId(pageId)) {
		throw new Error(
			`Wiki page id "${pageId}" is invalid. Use lowercase letters, digits, ".", "_", and "-"; ` +
				"nested lowercase path segments are allowed.",
		);
	}
	const declaredPageId = content.match(/^pageId:\s*(.+?)\s*$/m)?.[1];
	if (declaredPageId && declaredPageId !== pageId) {
		throw new Error(`Wiki draft declares pageId "${declaredPageId}" but its path requires "${pageId}"`);
	}
	const normalizedSources = normalizeSourcesList(content);
	if (!/^sources:\s*\[[^\]\n]*\]\s*$/m.test(normalizedSources)) {
		throw new Error(
			'Wiki drafts require sources as one inline bracketed list, for example "sources: [/corpus/a.md:1-2]"',
		);
	}
	return ensureStructuralSections(normalizedSources);
}

function normalizeSourcesList(content: string): string {
	const lines = content.replace(/\r\n/g, "\n").split("\n");
	if (lines[0] !== "---") {
		return content;
	}
	const frontmatterEnd = lines.indexOf("---", 1);
	if (frontmatterEnd === -1) {
		return content;
	}
	const sourcesLine = lines.findIndex(
		(line, index) => index > 0 && index < frontmatterEnd && /^sources:\s*$/.test(line),
	);
	if (sourcesLine === -1) {
		return content;
	}

	const sources: string[] = [];
	let nextLine = sourcesLine + 1;
	while (nextLine < frontmatterEnd) {
		const match = lines[nextLine].match(/^\s+-\s+(.+?)\s*$/);
		if (!match) {
			break;
		}
		const quoted = match[1].match(/^(["'])(.*)\1$/);
		const source = quoted ? quoted[2] : match[1];
		if (source.includes(",") || source.includes("[") || source.includes("]")) {
			throw new Error(`Wiki source "${source}" cannot be represented by the platform's inline list format`);
		}
		sources.push(source);
		nextLine += 1;
	}
	if (sources.length === 0) {
		return content;
	}
	lines.splice(sourcesLine, nextLine - sourcesLine, `sources: [${sources.join(", ")}]`);
	return lines.join("\n");
}

function ensureStructuralSections(content: string): string {
	const lines = content.replace(/\r\n/g, "\n").split("\n");
	const frontmatterEnd = lines[0] === "---" ? lines.indexOf("---", 1) : -1;
	if (frontmatterEnd === -1) {
		return content;
	}

	const sourcesLine = lines.slice(1, frontmatterEnd).find((line) => /^sources:\s*\[[^\]\n]*\]\s*$/.test(line));
	if (!sourcesLine) {
		return content;
	}
	const sources = sourcesLine
		.slice(sourcesLine.indexOf("[") + 1, sourcesLine.lastIndexOf("]"))
		.split(",")
		.map((source) => source.trim())
		.filter(Boolean);
	const body = lines.slice(frontmatterEnd + 1);

	while (body[0] === "") {
		body.shift();
	}
	if (!body.includes("## Overview")) {
		body.unshift("## Overview", "");
	}
	if (!body.includes("## Sources")) {
		while (body.at(-1) === "") {
			body.pop();
		}
		body.push("", "## Sources", "", ...sources.map((source) => `- ${source}`));
	}

	return [...lines.slice(0, frontmatterEnd + 1), "", ...body].join("\n");
}
