import {applyEdits, type FormattingOptions, type JSONPath, modify} from "jsonc-parser";
import {splitByteOrderMark} from "./line-endings";

/** Read and edit the text of a JSON file the user owns, which may start with a byte order mark `JSON.parse` rejects. */

export function parseJsonText(text: string): unknown
{
	return JSON.parse(splitByteOrderMark(text).body);
}

function detectFormatting(text: string): FormattingOptions
{
	const eol = text.includes("\r\n") ? "\r\n" : "\n";
	const indent = /\n([ \t]+)\S/.exec(text)?.[1] ?? "  ";
	const insertSpaces = !indent.startsWith("\t");
	return {
		insertSpaces,
		tabSize: insertSpaces ? indent.length : 1,
		eol,
	};
}

/**
 * Set one JSON path (undefined removes it), keeping every other byte. The edited region gets the file's own
 * indentation and line endings.
 */
export function editJsonText(text: string, jsonPath: JSONPath, value: unknown): string
{
	const {byteOrderMark, body} = splitByteOrderMark(text);
	const edits = modify(
		body,
		jsonPath,
		value,
		{
			formattingOptions: detectFormatting(body),
		},
	);
	return byteOrderMark + applyEdits(body, edits);
}
