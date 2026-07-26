import DOMPurify from "dompurify";
import { marked } from "marked";

const purifier = DOMPurify(window);

const MARKDOWN_TAGS = [
	"a",
	"b",
	"blockquote",
	"br",
	"code",
	"del",
	"em",
	"h1",
	"h2",
	"h3",
	"h4",
	"h5",
	"h6",
	"hr",
	"i",
	"li",
	"ol",
	"p",
	"pre",
	"strong",
	"table",
	"tbody",
	"td",
	"th",
	"thead",
	"tr",
	"ul",
];

/**
 * Converts assistant Markdown into the small HTML vocabulary used by the
 * technical answer surface. Repository-derived raw HTML is never trusted.
 */
export function renderMarkdownHtml(markdown: string, options: { citations?: boolean } = {}): string {
	const sanitized = purifier.sanitize(marked.parse(markdown, { async: false }) as string, {
		ALLOWED_TAGS: MARKDOWN_TAGS,
		ALLOWED_ATTR: ["class", "href", "start", "title"],
		ALLOW_ARIA_ATTR: false,
		ALLOW_DATA_ATTR: false,
	});
	// Citations become buttons only where a click handler exists to serve them.
	return options.citations ? linkifyCitations(sanitized) : sanitized;
}

/** `/corpus/path.md:12-30` — the provenance format the Agent is taught to emit. */
const CITATION_PATTERN =
	/\/corpus\/[^\s"'`<>()[\]{}（）【】《》：""''，。;；、!?！？]+?(?::(\d+)(?:-(\d+))?)?(?=$|[\s"'`<>()[\]{}（）【】《》：""''，。;；、!?！？:])/g;

/**
 * Turns corpus citations in the sanitized answer into clickable buttons.
 *
 * Runs after sanitization on a detached template, so the only markup added is
 * the button this code itself creates. `<pre>` blocks are left alone — quoted
 * source excerpts are not navigation.
 */
export function linkifyCitations(sanitizedHtml: string): string {
	const template = document.createElement("template");
	template.innerHTML = sanitizedHtml;
	linkifyNode(template.content);
	return template.innerHTML;
}

function linkifyNode(node: Node): void {
	if (node instanceof HTMLElement && (node.tagName === "PRE" || node.tagName === "A" || node.tagName === "BUTTON")) {
		return;
	}
	for (const child of [...node.childNodes]) {
		if (child.nodeType === Node.TEXT_NODE) {
			replaceCitationsInText(child as Text);
		} else {
			linkifyNode(child);
		}
	}
}

function replaceCitationsInText(text: Text): void {
	const value = text.textContent ?? "";
	CITATION_PATTERN.lastIndex = 0;
	if (!CITATION_PATTERN.test(value)) {
		return;
	}
	CITATION_PATTERN.lastIndex = 0;

	const fragment = document.createDocumentFragment();
	let cursor = 0;
	for (const match of value.matchAll(CITATION_PATTERN)) {
		const at = match.index ?? 0;
		if (at > cursor) {
			fragment.append(document.createTextNode(value.slice(cursor, at)));
		}
		fragment.append(citationButton(match[0]));
		cursor = at + match[0].length;
	}
	if (cursor < value.length) {
		fragment.append(document.createTextNode(value.slice(cursor)));
	}
	text.replaceWith(fragment);
}

function citationButton(citation: string): HTMLButtonElement {
	const lineSuffix = /:(\d+)(?:-(\d+))?$/.exec(citation);
	const button = document.createElement("button");
	button.type = "button";
	button.className = "citation";
	button.textContent = citation;
	button.title = "查看源文片段";
	button.dataset.path = lineSuffix ? citation.slice(0, lineSuffix.index) : citation;
	if (lineSuffix) {
		button.dataset.from = lineSuffix[1];
		button.dataset.to = lineSuffix[2] ?? lineSuffix[1];
	}
	return button;
}
