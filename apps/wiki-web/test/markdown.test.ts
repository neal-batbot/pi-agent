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
