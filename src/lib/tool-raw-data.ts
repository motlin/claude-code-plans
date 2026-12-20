// Upstream claude.ai/code's raw-data split for generic tool results (shared-909 `JA` + `Yn`, live 2026-12-19),
// dumped in .llm/upstream-sync/dumps/tool-output-body-kinds-live-2026-12-19.js.txt.

import {MAX_CHARS, prettyJson} from "./pretty-json";
import type {ToolBodyKind} from "./tool-body-kind";

/** A result split into what the Output section shows and the pretty JSON the "Raw data" fold holds. */
export interface RawDataSplit
{
	body?: ToolBodyKind;
	raw?: string;
}

/** Upstream's error-shaped JSON: an `error`/`errors` key holding an object or a string, or `ok`/`success` false. */
const ERROR_SHAPED = /^\s*\{[^{]*"(?:errors?"\s*:[\s[]*(?:\{|"[^"])|(?:ok|success)"\s*:\s*false)/;
/** A key whose value is a string or an array of strings. */
const STRING_ENTRY = /"(\w{1,40})"\s*:\s*("(?:[^"\\]|\\.)*"|\[(?:[\s,]*"(?:[^"\\]|\\.)*")+\s*\])/gi;
const MESSAGE_KEY = /^(?:message|msg|error|detail|reason)/i;
const PROSE = /\p{L} \p{L}{1,40} \S|\P{ASCII}/u;

/** Upstream `ov`: tools whose JSON stays the body. */
const EXEMPT_TOOLS = new Set(["FetchInboxMessage", "ReadNotifications"]);

function isJson(text: string): boolean
{
	return prettyJson(text) !== undefined;
}

/** Upstream `lc`: the strings a matched JSON string or string-array literal holds. */
function literalStrings(literal: string): string[]
{
	const value: unknown = JSON.parse(literal);
	return (Array.isArray(value) ? value : [value]).filter((v): v is string => typeof v === "string");
}

/** Upstream `JA`: a JSON result moves to raw; an error-shaped one keeps its message strings as a text body. */
export function splitRawJson(text: string): RawDataSplit
{
	const raw = prettyJson(text);
	if (raw === undefined) return {};
	if (!ERROR_SHAPED.test(text))
		return {
			raw,
		};
	const messages = [...(text.length > MAX_CHARS ? [] : text.matchAll(STRING_ENTRY))]
		.filter(([, key = "", literal = ""]) => MESSAGE_KEY.test(key) || PROSE.test(literal))
		.flatMap(([, , literal = ""]) => literalStrings(literal))
		.map((s) => s.trim())
		.filter((s) => s !== "" && !isJson(s));
	if (messages.length === 0) return {};
	return {
		body:
		{
			kind: "text",
			text: [...new Set(messages)].join("\n"),
			columns: false,
		},
		raw,
	};
}

/** Upstream `Yn`'s exemptions: the inbox tools and an MCP `browser_batch`, whose JSON stays the body. */
export function splitsRawData(toolName: string): boolean
{
	if (EXEMPT_TOOLS.has(toolName)) return false;
	const separator = toolName.lastIndexOf("__");
	const bare = separator < 0 ? toolName : toolName.slice(separator + 2);
	return bare.slice(bare.lastIndexOf(":") + 1) !== "browser_batch";
}
