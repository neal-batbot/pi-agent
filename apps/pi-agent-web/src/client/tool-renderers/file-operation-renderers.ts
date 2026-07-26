import type { ToolResultMessage } from "@earendil-works/pi-ai";
import {
	registerToolRenderer,
	renderHeader,
	type ToolRenderer,
	type ToolRenderResult,
} from "@earendil-works/pi-web-ui";
import { html, type TemplateResult } from "lit";
import { FilePenLine, FileText } from "lucide";
import {
	createEditPreview,
	createWritePreview,
	type EditToolDetails,
	type EditToolParams,
	type FileOperationPreview,
	shortenPath,
	type WriteToolParams,
} from "./file-operation-preview.js";

class WriteToolRenderer implements ToolRenderer<WriteToolParams, undefined> {
	render(
		params: WriteToolParams | undefined,
		result: ToolResultMessage<undefined> | undefined,
		isStreaming?: boolean,
	): ToolRenderResult {
		const preview = createWritePreview(params, result);
		const state = result ? (result.isError ? "error" : "complete") : isStreaming ? "inprogress" : "complete";

		return {
			content: html`
				<div class="space-y-3">
					${renderHeader(state, FileText, renderToolHeader("write", preview.path, preview.totalLines))}
					${preview.code ? renderCodePreview(preview) : ""}
					${preview.error ? renderErrorOutput(preview.error) : ""}
				</div>
			`,
			isCustom: false,
		};
	}
}

class EditToolRenderer implements ToolRenderer<EditToolParams, EditToolDetails | undefined> {
	render(
		params: EditToolParams | undefined,
		result: ToolResultMessage<EditToolDetails | undefined> | undefined,
		isStreaming?: boolean,
	): ToolRenderResult {
		const preview = createEditPreview(params, result);
		const state = result ? (result.isError ? "error" : "complete") : isStreaming ? "inprogress" : "complete";

		return {
			content: html`
				<div class="space-y-3">
					${renderHeader(state, FilePenLine, renderToolHeader("edit", preview.path))}
					${preview.diff ? renderDiffPreview(preview.diff) : ""}
					${preview.error ? renderErrorOutput(preview.error) : ""}
				</div>
			`,
			isCustom: false,
		};
	}
}

export function registerFileOperationRenderers(): void {
	registerToolRenderer("write", new WriteToolRenderer());
	registerToolRenderer("edit", new EditToolRenderer());
}

function renderToolHeader(toolName: string, path: string, totalLines?: number): TemplateResult {
	return html`
		<div class="flex min-w-0 items-center gap-2">
			<span class="font-medium">${toolName}</span>
			<span class="font-mono text-foreground break-all">${shortenPath(path)}</span>
			${
				typeof totalLines === "number" && totalLines > 10
					? html`<span class="text-xs text-muted-foreground">(${totalLines} lines)</span>`
					: ""
			}
		</div>
	`;
}

function renderCodePreview(preview: FileOperationPreview): TemplateResult {
	return html`
		<div class="space-y-2">
			<code-block .code=${preview.code ?? ""} language=${preview.language}></code-block>
			${
				preview.remainingLines
					? html`<div class="text-xs text-muted-foreground">
						... (${preview.remainingLines} more lines, ${preview.totalLines} total)
					</div>`
					: ""
			}
		</div>
	`;
}

function renderDiffPreview(diff: string): TemplateResult {
	return html`<code-block .code=${diff} language="diff"></code-block>`;
}

function renderErrorOutput(output: string): TemplateResult | string {
	if (!output) return "";
	return html`<console-block .content=${output} .variant=${"error"}></console-block>`;
}

registerFileOperationRenderers();
