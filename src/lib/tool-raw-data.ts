// Upstream claude.ai/code's raw-data split for generic tool results (shared-909 `JA` + `Yn`, live 2026-12-19),
// dumped in .llm/upstream-sync/dumps/tool-output-body-kinds-live-2026-12-19.js.txt; the structured-text test
// `nF`/`S1` and the `o6` exempt set come from cf07c1bec, the message sanitizer `ef` from c4f1cd2cf `lr`.

import {MAX_CHARS, prettyJson} from "./pretty-json";
import {maskSecrets} from "./secret-mask";
import type {ToolBodyKind} from "./tool-body-kind";
import {revealControlChars, revealSpoofing} from "./visible-text";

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

/** Upstream cf07c1bec `h`: an object opening on a quoted key. */
const JSON_KEY = String.raw`\{\s*\\?["'][^"'\n]{0,100}["']\s*:`;
/** Upstream cf07c1bec `g`: an XML declaration, doctype or tag. */
const MARKUP_TAG = String.raw`<(?:\?|!doctype|/?[a-z][\w:.-]{0,100}(?:\s|/?>))`;
/** Upstream cf07c1bec `_`: text that opens as JSON or a string array, or is markup as a whole. */
const STRUCTURED_START = new RegExp(
	String.raw`^(?:[\s[]*${JSON_KEY}|\s*\[[\s[]*"[^"]*",|\s*${MARKUP_TAG}[^]*>\s*$)`,
	"i",
);
/** Upstream cf07c1bec `v` (`S1`): a line from a JSON key, a line-leading tag or an indented JSON line on. */
const STRUCTURED_LINE = new RegExp(String.raw`(?:${JSON_KEY}|^[ \t]*${MARKUP_TAG}|^[ \t]+["\]}]).*`, "gim");

/** Upstream `ov`: tools whose JSON stays the body. */
const EXEMPT_TOOLS = new Set(["FetchInboxMessage", "ReadNotifications"]);
/** Upstream cf07c1bec `b` (`o6`) plus `browser_batch`: bare tool names whose output stays the body. */
const EXEMPT_BARE_NAMES = new Set([
	"browser_batch",
	"find",
	"get_page_text",
	"preview_console_logs",
	"preview_logs",
	"preview_snapshot",
	"read_clipboard",
	"read_console_messages",
	"read_network_requests",
	"read_page",
]);

/** Upstream c146c8a3b `Ji`: an SGR color or erase-line sequence. */
// eslint-disable-next-line no-control-regex -- matching ESC is the point
const SGR = /\x1b\[(?:[0-9]{0,3};)*[0-9]{0,3}[mK]/g;
/** Upstream c146c8a3b `Yi`: an OSC/DCS/APC opener never terminated. */
// eslint-disable-next-line no-control-regex -- matching ESC is the point
const DANGLING_STRING_OPENER = /\x1b[\]P^_Xk](?![^\x07\x1b]*(?:\x07|\x1b\\))/g;
/** Upstream shared-3 `d6`: any terminal escape sequence. */
const ESCAPE_SEQUENCE =
	// eslint-disable-next-line no-control-regex -- matching ESC is the point
	/\x1b(?:\[[0-9:;<=>?]*[ -/]*[@-~]|[\]P^_Xk][^\x07\x1b]*(?:\x07|\x1b\\)?|[ -/]*[0-OQ-WYZ\\`a-jl-~])/g;

/** Upstream cf07c1bec `y` (`nF`): text that reads as JSON or markup, wholly or mostly. */
function looksStructured(text: string): boolean
{
	if (STRUCTURED_START.test(text) || text.replace(STRUCTURED_LINE, "").length * 2 < text.length) return true;
	if (text.length > MAX_CHARS || !/^\s*[[{]/.test(text)) return false;
	try
	{
		const value: unknown = JSON.parse(text);
		return typeof value === "object" && value !== null;
	}
	catch
	{
		return false;
	}
}

/**
 * Upstream c4f1cd2cf `cr`: controls shown as `[U+XXXX]`. When escapes hid a secret, the masked escape-free text is
 * shown with each escape sequence after it on its own line instead.
 */
function revealEscapes(text: string): string
{
	const plain = text.replace(ESCAPE_SEQUENCE, "");
	const masked = maskSecrets(plain);
	if (revealControlChars(text) === text || masked === plain) return revealControlChars(text);
	return revealControlChars(
		[masked, ...Array.from(text.matchAll(ESCAPE_SEQUENCE), ([sequence]) => sequence)].join("\n"),
	);
}

/** Upstream `ef` (c4f1cd2cf `lr`): message text made safe to show: colors dropped, secrets masked, controls and spoofing shown. */
function displaySafe(text: string): string
{
	const uncolored = text.replace(SGR, "");
	const closed = uncolored.replace(DANGLING_STRING_OPENER, "");
	const masked = maskSecrets(closed);
	return revealSpoofing(maskSecrets(revealEscapes(masked === closed ? uncolored : masked)));
}

/** Upstream `lc`: the strings a matched JSON string or string-array literal holds. */
function literalStrings(literal: string): string[]
{
	const value: unknown = JSON.parse(literal);
	return (Array.isArray(value) ? value : [value]).filter((v): v is string => typeof v === "string");
}

/** The pretty JSON, else the text with its first line pretty-printed when that line is JSON. */
function rawOf(text: string): string
{
	return prettyJson(text) ?? text.replace(/^.*/, (line) => prettyJson(line) ?? line);
}

/** Upstream `JA`'s error body: the message strings, with any text before and after the JSON kept around them. */
function errorBody(text: string): string
{
	const messages = [...(text.length > MAX_CHARS ? [] : text.matchAll(STRING_ENTRY))]
		.filter(([, key = "", literal = ""]) => MESSAGE_KEY.test(key) || PROSE.test(literal))
		.flatMap(([, , literal = ""]) => literalStrings(literal))
		.filter((s) => s.trim() !== "" && !looksStructured(s));
	if (messages.length === 0) return "";
	const before = text.slice(0, Math.max(0, text.search(STRUCTURED_LINE))).trim();
	const after = text.slice(text.lastIndexOf("}") + 1).replace(/^\s*\]/, "");
	return `${before.replace(/\[$/, "")} ${displaySafe([...new Set(messages)].join("\n"))}${/^\s/.test(after) ? after : ""}`.trim();
}

/**
 * Upstream `JA`: structured text (JSON or markup) moves to raw. An error-shaped JSON keeps its message strings,
 * with the text around the JSON, as a text body; one with no message strings stays as it is.
 */
export function splitRawJson(text: string): RawDataSplit
{
	if (!looksStructured(text)) return {};
	if (!ERROR_SHAPED.test(text))
		return {
			raw: rawOf(text),
		};
	const body = errorBody(text);
	if (body === "") return {};
	return {
		body:
		{
			kind: "text",
			text: body,
			columns: false,
		},
		raw: rawOf(text),
	};
}

/** Upstream `Yn`'s exemptions: the inbox tools, and by bare name `browser_batch` and the `o6` page readers. */
export function splitsRawData(toolName: string): boolean
{
	if (EXEMPT_TOOLS.has(toolName)) return false;
	const separator = toolName.lastIndexOf("__");
	const bare = separator < 0 ? toolName : toolName.slice(separator + 2);
	return !EXEMPT_BARE_NAMES.has(bare.slice(bare.lastIndexOf(":") + 1));
}
