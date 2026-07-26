// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { renderMarkdownHtml } from "../src/client/markdown.js";

describe("assistant Markdown", () => {
	it("keeps technical formatting while removing executable HTML", () => {
		const rendered = renderMarkdownHtml(`
## DBCTL

Use **POLSEL** and [the manual](https://example.com/manual).

<img src=x onerror="globalThis.pwned = true">
<script>globalThis.pwned = true</script>
<a href="javascript:alert(1)">unsafe link</a>
`);

		expect(rendered).toContain("<h2>DBCTL</h2>");
		expect(rendered).toContain("<strong>POLSEL</strong>");
		expect(rendered).toContain('href="https://example.com/manual"');
		expect(rendered).not.toContain("<script");
		expect(rendered).not.toContain("<img");
		expect(rendered).not.toContain("onerror");
		expect(rendered).not.toContain("javascript:");
	});
});

describe("citation linkify", () => {
	it("turns corpus citations into buttons with line data", () => {
		const html = renderMarkdownHtml("依据 `/corpus/NS800RT102x/manual.md:30-32` 判断。", { citations: true });
		const template = document.createElement("template");
		template.innerHTML = html;
		const button = template.content.querySelector<HTMLButtonElement>("button.citation");
		expect(button?.textContent).toBe("/corpus/NS800RT102x/manual.md:30-32");
		expect(button?.dataset.path).toBe("/corpus/NS800RT102x/manual.md");
		expect(button?.dataset.from).toBe("30");
		expect(button?.dataset.to).toBe("32");
	});

	it("handles bare paths and single-line citations in plain text", () => {
		const html = renderMarkdownHtml("见 /corpus/a/b.h:42 和 /corpus/c.md（后者无行号）", { citations: true });
		const template = document.createElement("template");
		template.innerHTML = html;
		const buttons = [...template.content.querySelectorAll<HTMLButtonElement>("button.citation")];
		expect(buttons.map((b) => b.dataset.path)).toEqual(["/corpus/a/b.h", "/corpus/c.md"]);
		expect(buttons[0].dataset.from).toBe("42");
		expect(buttons[0].dataset.to).toBe("42");
		expect(buttons[1].dataset.from).toBeUndefined();
	});

	it("leaves pre blocks and non-corpus paths untouched", () => {
		const html = renderMarkdownHtml("```\n/corpus/in/pre.md:1\n```\n\n/wiki/pages/x.md:2", { citations: true });
		expect(html).not.toContain("citation");
	});

	it("adds no buttons when citations are off", () => {
		const html = renderMarkdownHtml("看 /corpus/a.md:1", {});
		expect(html).not.toContain("<button");
	});
});
