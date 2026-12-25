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
 * `edited` with the byte order mark and line break of `original`, for an editor that drops them. A text that differs
 * from `original` only in those is `original` itself, so it does not count as an edit.
 */
export function withFormatOf(original: string, edited: string): string
{
	const {byteOrderMark, body} = splitByteOrderMark(original);
	const text = splitByteOrderMark(edited).body;
	if (sameExceptLineBreaks(text, body)) return original;
	return byteOrderMark + withLineBreak(text, lineBreakOf(body));
}

/** Upstream `Gp` and `dD`. */
export function sameExceptLineBreaks(a: string, b: string): boolean
{
	if (a === b) return true;
	if (!a.includes("\r") && !b.includes("\r")) return false;
	return withLineBreak(a, "\n") === withLineBreak(b, "\n");
}
