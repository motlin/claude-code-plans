import {asRecord} from "./narrow";

/** Upstream's `Jv`: a carriage return ending a line, or the text. */
export const CARRIAGE_RETURN_LINE_END = /\r(?:\n|$)/;

/** A string field of a tool input, else undefined. */
export function stringField(input: Record<string, unknown>, key: string): string | undefined
{
	const value = input[key];
	return typeof value === "string" ? value : undefined;
}

/** Line endings normalised for the line diff, so an ending-only change has no hunks (upstream's `vn`). */
export function diffText(text: string): string
{
	return text.replaceAll("\r\n", "\n");
}

/** Upstream's `gw.lineEndingsMayChange` (z6czbH). */
export const LINE_ENDINGS_MAY_CHANGE_NOTE = "May also change line endings.";

/** Upstream's `Zv`: without the file, a carriage return in the new text may change its line endings. */
export function lineEndingsMayChange(name: string, input: Record<string, unknown>): boolean
{
	const content = stringField(input, "content");
	if (name === "Write" && content !== undefined && CARRIAGE_RETURN_LINE_END.test(content)) return true;
	const listed: unknown[] = Array.isArray(input["edits"]) ? input["edits"] : [];
	return [input, ...listed].some((edit) =>
	{
		const record = asRecord(edit);
		if (record === undefined) return false;
		const newString = stringField(record, "new_string");
		return (
			stringField(record, "old_string") !== undefined &&
			newString !== undefined &&
			CARRIAGE_RETURN_LINE_END.test(newString)
		);
	});
}

/** Upstream's `R2` (shared-18): some edit's old and new text differ only in their line endings. */
export function changesOnlyLineEndings(input: Record<string, unknown>): boolean
{
	const edits: unknown[] = Array.isArray(input["edits"]) ? input["edits"] : [input];
	return edits.some((edit) =>
	{
		const record = asRecord(edit);
		if (record === undefined) return false;
		const oldString = stringField(record, "old_string");
		const newString = stringField(record, "new_string");
		return (
			oldString !== undefined &&
			newString !== undefined &&
			oldString !== newString &&
			diffText(oldString) === diffText(newString)
		);
	});
}

/** Upstream's `hS`/`gy` (kHNf/0): read and shown instead of a change over the preview cap. */
export const FILE_CHANGE_TOO_LARGE_NOTE =
	"Preview unavailable — this change is too large to show here (over 200,000 characters). The full change appears in the conversation after it runs.";
