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
export function renderMarkdownHtml(markdown: string): string {
	return purifier.sanitize(marked.parse(markdown, { async: false }) as string, {
		ALLOWED_TAGS: MARKDOWN_TAGS,
		ALLOWED_ATTR: ["class", "href", "start", "title"],
		ALLOW_ARIA_ATTR: false,
		ALLOW_DATA_ATTR: false,
	});
}
