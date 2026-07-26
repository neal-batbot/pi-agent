import type { ToolResultMessage } from "@earendil-works/pi-ai";

export interface WriteToolParams {
	path?: unknown;
	file_path?: unknown;
	content?: unknown;
}

export interface EditToolParams {
	path?: unknown;
	file_path?: unknown;
	edits?: unknown;
}

export interface EditToolDetails {
	diff?: unknown;
}

export interface FileOperationPreview {
	path: string;
	code?: string;
	language: string;
	totalLines?: number;
	remainingLines?: number;
	diff?: string;
	error?: string;
}

export function createWritePreview(
	params: WriteToolParams | undefined,
	result: ToolResultMessage<undefined> | undefined,
): FileOperationPreview {
	const path = readPath(params);
	const content = typeof params?.content === "string" ? params.content : undefined;
	const error = result?.isError ? getResultText(result) : undefined;
	if (!content) return { path, language: getLanguageFromPath(path), error };
	const lines = trimTrailingEmptyLines(content.split("\n"));
	const previewLines = lines.slice(0, 10);
	return {
		path,
		code: previewLines.join("\n"),
		language: getLanguageFromPath(path),
		totalLines: lines.length,
		remainingLines: Math.max(0, lines.length - previewLines.length),
		error,
	};
}

export function createEditPreview(
	params: EditToolParams | undefined,
	result: ToolResultMessage<EditToolDetails | undefined> | undefined,
): FileOperationPreview {
	const path = readPath(params);
	return {
		path,
		language: getLanguageFromPath(path),
		diff: typeof result?.details?.diff === "string" ? result.details.diff : undefined,
		error: result?.isError ? getResultText(result) : undefined,
	};
}

export function shortenPath(path: string): string {
	const parts = path.split(/[\\/]/).filter(Boolean);
	if (parts.length <= 3) return path;
	return `.../${parts.slice(-3).join("/")}`;
}

function readPath(params: WriteToolParams | EditToolParams | undefined): string {
	if (typeof params?.path === "string" && params.path.trim()) return params.path;
	if (typeof params?.file_path === "string" && params.file_path.trim()) return params.file_path;
	return "unknown file";
}

function getResultText(result: ToolResultMessage<unknown> | undefined): string {
	return (
		result?.content
			.filter((content) => content.type === "text")
			.map((content) => content.text)
			.join("\n") ?? ""
	);
}

function trimTrailingEmptyLines(lines: string[]): string[] {
	let end = lines.length;
	while (end > 0 && lines[end - 1] === "") {
		end--;
	}
	return lines.slice(0, end);
}

function getLanguageFromPath(path: string): string {
	const extension = path.split(".").pop()?.toLowerCase();
	switch (extension) {
		case "html":
		case "htm":
			return "html";
		case "css":
			return "css";
		case "js":
		case "mjs":
		case "cjs":
			return "javascript";
		case "ts":
		case "mts":
		case "cts":
			return "typescript";
		case "tsx":
			return "tsx";
		case "jsx":
			return "jsx";
		case "json":
			return "json";
		case "md":
		case "mdx":
			return "markdown";
		case "svg":
			return "xml";
		default:
			return "text";
	}
}
