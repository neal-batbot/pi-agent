import type { ToolResultMessage } from "@earendil-works/pi-ai";
import { getToolRenderer, renderTool } from "@earendil-works/pi-web-ui";
import { describe, expect, it, vi } from "vitest";
import "../src/client/tool-renderers/file-operation-renderers.js";
import { createEditPreview, createWritePreview } from "../src/client/tool-renderers/file-operation-preview.js";

vi.hoisted(() => {
	class TestDOMMatrix {}
	Object.assign(globalThis, { DOMMatrix: TestDOMMatrix });
});

describe("file operation renderers", () => {
	it("previews write tool calls like Pi without JSON-encoding the full input", () => {
		const result: ToolResultMessage<undefined> = {
			role: "toolResult",
			toolCallId: "tool-1",
			toolName: "write",
			content: [{ type: "text", text: "Successfully wrote 10003 bytes to tetris.html" }],
			isError: false,
			timestamp: 1,
		};
		const content = Array.from({ length: 12 }, (_, index) => `<div>${index + 1}</div>`).join("\n");

		const preview = createWritePreview(
			{
				path: "tetris.html",
				content,
			},
			result,
		);

		expect(preview).toMatchObject({
			path: "tetris.html",
			language: "html",
			totalLines: 12,
			remainingLines: 2,
		});
		expect(preview.code).toContain("<div>1</div>");
		expect(preview.code).toContain("<div>10</div>");
		expect(preview.code).not.toContain("<div>11</div>");
		expect(JSON.stringify(preview)).not.toContain('"content"');
	});

	it("surfaces write errors without hiding the file preview", () => {
		const result: ToolResultMessage<undefined> = {
			role: "toolResult",
			toolCallId: "tool-1",
			toolName: "write",
			content: [{ type: "text", text: "Permission denied" }],
			isError: true,
			timestamp: 1,
		};

		const preview = createWritePreview({ path: "tetris.html", content: "<html></html>" }, result);

		expect(preview).toMatchObject({ path: "tetris.html", error: "Permission denied" });
		expect(preview.code).toBe("<html></html>");
	});

	it("previews edit tool calls with diff details", () => {
		const result: ToolResultMessage<{ diff: string }> = {
			role: "toolResult",
			toolCallId: "tool-1",
			toolName: "edit",
			content: [{ type: "text", text: "Edited src/app.ts" }],
			details: { diff: "-old\n+new" },
			isError: false,
			timestamp: 1,
		};

		const preview = createEditPreview({ path: "src/app.ts" }, result);

		expect(preview).toEqual({
			path: "src/app.ts",
			language: "typescript",
			diff: "-old\n+new",
			error: undefined,
		});
	});

	it("registers write and edit renderers with the web-ui tool registry", () => {
		expect(getToolRenderer("write")).toBeDefined();
		expect(getToolRenderer("edit")).toBeDefined();
	});

	it("renders write through the app-local renderer instead of the default JSON renderer", () => {
		installSvgDocumentStub();
		const result: ToolResultMessage<undefined> = {
			role: "toolResult",
			toolCallId: "tool-1",
			toolName: "write",
			content: [{ type: "text", text: "Successfully wrote 10003 bytes to tetris.html" }],
			isError: false,
			timestamp: 1,
		};
		const content = Array.from({ length: 12 }, (_, index) => `<section>${index + 1}</section>`).join("\n");

		const renderResult = renderTool("write", { path: "tetris.html", content }, result, false);
		const renderedText = flattenLitResult(renderResult.content);

		expect(renderResult.isCustom).toBe(false);
		expect(renderedText).toContain("write");
		expect(renderedText).toContain("tetris.html");
		expect(renderedText).toContain("<section>1</section>");
		expect(renderedText).not.toContain("<section>11</section>");
		expect(renderedText).not.toContain("Tool Call");
		expect(renderedText).not.toContain("Input");
		expect(renderedText).not.toContain("Output");
		expect(renderedText).not.toContain('"content"');
	});
});

interface LitTemplateLike {
	strings: readonly string[];
	values: readonly unknown[];
}

function flattenLitResult(value: unknown): string {
	if (isLitTemplate(value)) {
		return [...value.strings, ...value.values.map((nestedValue) => flattenLitResult(nestedValue))].join("");
	}
	if (Array.isArray(value)) {
		return value.map((nestedValue) => flattenLitResult(nestedValue)).join("");
	}
	if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
		return String(value);
	}
	return "";
}

function isLitTemplate(value: unknown): value is LitTemplateLike {
	if (typeof value !== "object" || value === null) return false;
	const candidate = value as Record<string, unknown>;
	return Array.isArray(candidate.strings) && Array.isArray(candidate.values);
}

function installSvgDocumentStub(): void {
	class TestSvgElement {
		private readonly attributes = new Map<string, string>();
		private readonly children: TestSvgElement[] = [];

		constructor(private readonly tagName: string) {}

		setAttribute(name: string, value: string): void {
			this.attributes.set(name, value);
		}

		appendChild(child: TestSvgElement): TestSvgElement {
			this.children.push(child);
			return child;
		}

		get outerHTML(): string {
			const attributes = [...this.attributes.entries()].map(([name, value]) => ` ${name}="${value}"`).join("");
			return `<${this.tagName}${attributes}>${this.children.map((child) => child.outerHTML).join("")}</${this.tagName}>`;
		}
	}

	Object.assign(globalThis, {
		document: {
			createElementNS: (_namespace: string, tagName: string) => new TestSvgElement(tagName),
		},
	});
}
