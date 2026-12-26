import type {EditorSelection} from "@codemirror/state";

import {splitByteOrderMark, withLineBreak} from "./line-endings";

/** What a closed file's editor gets back when the file opens again. */
export interface SourceEditorMemory
{
	/** The text without a byte order mark and with LF line breaks. */
	doc: string;
	selection: EditorSelection;
	/** The value of CodeMirror's `historyField`. */
	history: unknown;
}

const MAX_FILES = 32;
const MAX_CHARACTERS = 1_000_000;

/** Upstream `vp`, oldest first. It holds file text, so it stays in memory only. */
const memories = new Map<string, SourceEditorMemory>();

export function sourceEditorMemoryKey(sessionId: string | undefined, path: string): string
{
	return `${sessionId ?? ""}\u0000${path}`;
}

/** A file's text as the editor holds it, whatever its byte order mark and line breaks. */
function comparableText(text: string): string
{
	return withLineBreak(splitByteOrderMark(text).body, "\n");
}

export function rememberSourceEditor(key: string, memory: SourceEditorMemory): void
{
	if (memory.doc.length > MAX_CHARACTERS) return;
	memories.delete(key);
	memories.set(key, memory);
	const [oldest] = memories.keys();
	if (memories.size > MAX_FILES && oldest !== undefined) memories.delete(oldest);
}

/** Takes the file's memory out, and returns it only if the file still holds the same text. */
export function takeSourceEditorMemory(key: string, text: string): SourceEditorMemory | undefined
{
	const memory = memories.get(key);
	memories.delete(key);
	return memory?.doc === comparableText(text) ? memory : undefined;
}
