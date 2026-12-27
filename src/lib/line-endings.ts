/**
 * Line endings and byte order mark of an edited file, as upstream's File editor (`cbd02b8f2`)
 * handles them: a document has one line break and no mark, and texts that differ only in their
 * line breaks count as the same.
 */

const LINE_BREAK = /\r\n|\r|\n/g;

/** Upstream `Ii`. */
export function withLineBreak(text: string, lineBreak: string): string
{
	return text.replace(LINE_BREAK, lineBreak);
}

/** Upstream `Ga`: CRLF when more than half of the breaks are CRLF or a lone CR. */
export function lineBreakOf(text: string): "\n" | "\r\n"
{
	const breaks = text.match(LINE_BREAK) ?? [];
	const withCarriageReturn = breaks.filter((lineBreak) => lineBreak !== "\n");
	return withCarriageReturn.length > breaks.length / 2 ? "\r\n" : "\n";
}

/** Upstream `Ua` and `Wa`: a leading U+FEFF, or "", and the text after it. */
export function splitByteOrderMark(text: string):
{
	byteOrderMark: string;
	body: string;
}
{
	const byteOrderMark = text.startsWith("\uFEFF") ? "\uFEFF" : "";
	return {
		byteOrderMark,
		body: text.slice(byteOrderMark.length),
	};
}

/**
 * A leading `---` line, the lines up to the next `---` line, and the blank lines after it, or "". A blank line straight
 * after the first `---` makes that a rule, not the start of a block.
 */
function frontmatterOf(text: string): string
{
	const lines = text.match(/[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/g) ?? [];
	const isFence = (line: string | undefined) => line?.trimEnd() === "---";
	if (!isFence(lines[0]) || lines[1]?.trim() === "") return "";
	const closing = lines.findIndex((line, index) => index > 0 && isFence(line));
	if (closing === -1) return "";
	const bodyStart = lines.findIndex((line, index) => index > closing && line.trim() !== "");
	return lines.slice(0, bodyStart === -1 ? lines.length : bodyStart).join("");
}

/**
 * The start of a markdown file that a rich text editor cannot hold, being its byte order mark and frontmatter block, or
 * "", and the text after it.
 */
export function splitFrontmatter(markdown: string):
{
	head: string;
	body: string;
}
{
	const {byteOrderMark, body} = splitByteOrderMark(markdown);
	const head = byteOrderMark + frontmatterOf(body);
	return {
		head,
		body: markdown.slice(head.length),
	};
}

/** `text` without the line breaks it ends in. */
function withoutLastBreaks(text: string): string
{
	return text.replace(/[\r\n]+$/, "");
}

/**
 * `edited`, the new text of the body of `original`, with the head and line break of `original` and the line breaks it
 * ends in, for an editor that is given only the body, writes LF and may drop or add last line breaks. An emptied body
 * stays empty. A text that differs from that body only in its line breaks, or in how many it ends in, gives `original`
 * itself, so it does not count as an edit.
 */
export function withFormatOf(original: string, edited: string): string
{
	const {head, body} = splitFrontmatter(original);
	const text = withoutLastBreaks(edited);
	if (sameExceptLineBreaks(text, withoutLastBreaks(body))) return original;
	if (text === "") return head;
	const lineBreak = lineBreakOf(original);
	const separator = /[^\uFEFF\r\n]$/.test(head) ? lineBreak : "";
	const lastBreaks = original.slice(withoutLastBreaks(original).length);
	return head + separator + withLineBreak(text + lastBreaks, lineBreak);
}

/** Upstream `Gp` and `dD`. */
export function sameExceptLineBreaks(a: string, b: string): boolean
{
	if (a === b) return true;
	if (!a.includes("\r") && !b.includes("\r")) return false;
	return withLineBreak(a, "\n") === withLineBreak(b, "\n");
}
