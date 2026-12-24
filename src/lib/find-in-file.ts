import {escapeRegExp} from "./search-text";

export interface FindRange
{
	start: number;
	end: number;
}

/** The find bar's "Search options". */
export interface FindOptions
{
	matchCase: boolean;
	wholeWord: boolean;
	regexp: boolean;
}

export const DEFAULT_FIND_OPTIONS: FindOptions =
{
	matchCase: false,
	wholeWord: false,
	regexp: false,
};

/** Every non-overlapping `[start, end)` match in one line, as UTF-16 offsets. */
export interface FindMatcher
{
	(line: string): [number, number][];
	/** The query ran as a regular expression, which skips lines over `REGEXP_LINE_LIMIT`. */
	isRegExp: boolean;
	/** The pattern took too long, so nothing matches. */
	isRefused: boolean;
	/** No line has an answer for this query yet. */
	isUnanswered: boolean;
	/** The line's matches are not known yet, so the matcher returns none for now. */
	awaits: (line: string) => boolean;
}

const REGEXP_LINE_LIMIT = 1000;

/** How long a regexp scan runs before it pauses. */
export const REGEXP_SCAN_BUDGET_MS = 250;

export const FILE_MATCH_LIMIT = 1_000_000;

const STARTS_WITH_WORD = /^[\p{L}\p{N}_]/u;
const ENDS_WITH_WORD = /[\p{L}\p{N}_]\p{M}*$/u;

/**
 * Lowercase text without moving any offset: "İ" is the one letter whose lowercase
 * is longer, so it stays, and "Σ" folds the same at the end of a word as inside it.
 */
export function foldCase(text: string): string
{
	return text
		.replaceAll("Σ", "σ")
		.split("İ")
		.map((part) => part.toLowerCase())
		.join("İ");
}

function substringMatches(text: string, query: string): [number, number][]
{
	const matches: [number, number][] = [];
	for (let start = text.indexOf(query); start !== -1; start = text.indexOf(query, start + query.length))
	{
		matches.push([start, start + query.length]);
	}
	return matches;
}

function compilePattern(source: string, flags: string): RegExp | null
{
	try
	{
		return new RegExp(source, flags);
	}
	catch
	{
		return null;
	}
}

/** The pattern for a whole-word or regexp query, or `null` when the regexp is invalid (upstream `b`). */
export function findPattern(query: string, options: FindOptions): RegExp | null
{
	const source = options.regexp ? query : escapeRegExp(query);
	const flags = options.matchCase ? "gu" : "giu";
	// Compiled before wrapping, which would balance a stray `)(`.
	const pattern = compilePattern(source, flags);
	if (pattern === null || !options.wholeWord) return pattern;
	const before = options.regexp || STARTS_WITH_WORD.test(query) ? "(?<![\\p{L}\\p{N}_]\\p{M}*)" : "";
	const after = options.regexp || ENDS_WITH_WORD.test(query) ? "(?![\\p{L}\\p{N}_]|\\p{M})" : "";
	return new RegExp(`${before}(?:${source})${after}`, flags);
}

/** Regexp matchers skip long lines, where a pattern could backtrack for too long (upstream `Se`). */
export function skipsLine(isRegExp: boolean, line: string): boolean
{
	return isRegExp && line.length > REGEXP_LINE_LIMIT;
}

/** Every match of `pattern`, which has the `g` and `u` flags; a zero-length match does not count. */
export function patternMatches(pattern: RegExp, line: string): [number, number][]
{
	return [...line.matchAll(pattern)]
		.filter((match) => match[0] !== "")
		.map((match) => [match.index, match.index + match[0].length]);
}

function lineMatcher(isRegExp: boolean, match: (line: string) => [number, number][]): FindMatcher
{
	return Object.assign(
		match,
		{
			isRegExp,
			isRefused: false,
			isUnanswered: false,
			awaits: () => false,
		},
	);
}

/**
 * Upstream's find matcher (c5fbdc8eb `x`), or `null` when the query cannot match:
 * it is empty, spans lines, or is an invalid regular expression.
 */
export function fileFindMatcher(query: string, options: FindOptions): FindMatcher | null
{
	if (query === "" || (!options.regexp && query.includes("\n"))) return null;
	if (!options.regexp && !options.wholeWord)
	{
		if (options.matchCase) return lineMatcher(false, (line) => substringMatches(line, query));
		const folded = foldCase(query);
		return lineMatcher(false, (line) => substringMatches(foldCase(line), folded));
	}
	const pattern = findPattern(query, options);
	if (pattern === null) return null;
	return lineMatcher(options.regexp, (line) =>
		skipsLine(options.regexp, line) ? [] : patternMatches(pattern, line),
	);
}

/** The matches a scan of a whole file has found so far. */
export interface FileFindScan
{
	/** The one-based line of each match, so a line with two matches is listed twice. */
	lines: number[];
	/** A regexp scan skipped a line over `REGEXP_LINE_LIMIT`. */
	longLines: boolean;
	/** The one-based lines the matcher still `awaits`. */
	waiting: number[];
	/** Where a paused scan continues, or `null` once the scan has finished. */
	resume:
	{
		from: number;
		line: number;
	} | null;
}

const UNSTARTED_SCAN: FileFindScan =
{
	lines: [],
	longLines: false,
	waiting: [],
	resume:
	{
		from: 0,
		line: 1,
	},
};

/**
 * Scan `content` line by line (upstream c5cf26fff `we`). A regexp scan pauses once
 * its time budget runs out; pass the paused scan back as `previous` to continue it.
 */
export function scanFileFind(
	content: string,
	matcher: FindMatcher,
	{
		previous = UNSTARTED_SCAN,
		now = () => performance.now(),
		limit = FILE_MATCH_LIMIT,
	}:
	{
		previous?: FileFindScan;
		now?: () => number;
		limit?: number;
	} = {},
): FileFindScan
{
	if (previous.resume === null) return previous;
	const lines = [...previous.lines];
	const waiting = [...previous.waiting];
	let {longLines} = previous;
	let {from, line} = previous.resume;
	const deadline = matcher.isRegExp ? now() + REGEXP_SCAN_BUDGET_MS : null;
	while (from <= content.length && lines.length < limit)
	{
		if (deadline !== null && now() >= deadline)
		{
			return {
				lines,
				longLines,
				waiting,
				resume:
				{
					from,
					line,
				},
			};
		}
		const newline = content.indexOf("\n", from);
		const end = newline === -1 ? content.length : newline;
		const text = content.slice(from, end > from && content[end - 1] === "\r" ? end - 1 : end);
		longLines ||= skipsLine(matcher.isRegExp, text);
		if (matcher.awaits(text)) waiting.push(line);
		const count = Math.min(matcher(text).length, limit - lines.length);
		for (let match = 0; match < count; match++) lines.push(line);
		from = end + 1;
		line++;
	}
	return {
		lines,
		longLines,
		waiting,
		resume: null,
	};
}

/**
 * The one-based line of each match with every option off (upstream `Te`): one
 * unbudgeted scan. The caller folds the content with `foldCase`, so it can keep
 * the folded text while the query changes.
 */
export function scanPlainFind(foldedContent: string, query: string, limit: number = FILE_MATCH_LIMIT): number[]
{
	const folded = foldCase(query);
	if (folded === "" || folded.includes("\n")) return [];
	const lines: number[] = [];
	let line = 1;
	let newline = foldedContent.indexOf("\n");
	let start = foldedContent.indexOf(folded);
	while (start !== -1 && lines.length < limit)
	{
		while (newline !== -1 && newline < start)
		{
			line++;
			newline = foldedContent.indexOf("\n", newline + 1);
		}
		lines.push(line);
		start = foldedContent.indexOf(folded, start + folded.length);
	}
	return lines;
}

/**
 * The next (1) or previous (-1) match index (upstream `Xe`), where -1 is no current
 * match. Stepping wraps, except that next on the last match of a paused scan stays
 * put and asks the caller to `resume` the scan, then step again. While lines are
 * `waiting` for the regexp worker, next on the last match just stays put.
 */
export function stepFileFind(
	{
		index,
		count,
		partial,
		waiting,
	}:
	{
		index: number;
		count: number;
		partial: boolean;
		waiting: boolean;
	},
	direction: 1 | -1,
):
{
	index: number;
	resume: boolean;
}
{
	if (partial && direction === 1 && index >= count - 1)
	{
		return {
			index,
			resume: true,
		};
	}
	if (count === 0 || (waiting && direction === 1 && index >= count - 1))
	{
		return {
			index,
			resume: false,
		};
	}
	const from = index < 0 && direction === -1 ? 0 : index;
	return {
		index: (from + direction + count) % count,
		resume: false,
	};
}

/**
 * The index of the first match on or after `line` (1), or the last on or before it
 * (-1), wrapping around; -1 with no matches (upstream `Ee`). `lines` is in order.
 */
export function nearestMatch(lines: readonly number[], line: number, direction: 1 | -1): number
{
	if (lines.length === 0) return -1;
	let low = 0;
	let high = lines.length;
	while (low < high)
	{
		const middle = (low + high) >>> 1;
		const value = lines[middle] ?? 0;
		if (direction === 1 ? value < line : value <= line) low = middle + 1;
		else high = middle;
	}
	if (direction === 1) return low < lines.length ? low : 0;
	return low > 0 ? low - 1 : lines.length - 1;
}

/** What makes a match the current one, so it survives a rescan. */
export type FindAnchor =
	|
	  {
			kind: "index";
			index: number;
	  }
	|
	  {
			/** The first match on the line, and no match when the line has none. */
			kind: "exact";
			line: number;
	  }
	|
	  {
			kind: "onOrAfter";
			line: number;
			/** Which of the line's own matches to take, zero-based; the first unless given. */
			ordinal?: number;
	  };

/** The current match's index, or -1 when there is none or the scan has not reached it yet (upstream `Ge`). */
export function currentMatch(anchor: FindAnchor, {lines, waiting, resume}: FileFindScan): number
{
	if (anchor.kind === "index") return Math.min(anchor.index, lines.length - 1);
	const {line} = anchor;
	const index = nearestMatch(lines, line, 1);
	const matchLine = lines[index];
	if (anchor.kind === "exact") return matchLine === line ? index : -1;
	const incomplete = resume !== null || waiting.length > 0;
	if (incomplete && (lines.at(-1) ?? 0) < line) return -1;
	const awaited = waiting.find((waitingLine) => waitingLine >= line);
	if (awaited !== undefined && matchLine !== undefined && awaited < matchLine) return -1;
	const ordinalIndex = index + (anchor.ordinal ?? 0);
	return matchLine === line && lines[ordinalIndex] === line ? ordinalIndex : index;
}

const PREFILL_LIMIT = 200;

/** A selection within one line of a file. */
export interface LineSelection
{
	/** The one-based line. */
	line: number;
	/** The selection's zero-based start in the line. */
	column: number;
	text: string;
	lineText: string;
}

/**
 * The query the find bar opens with for a selection, and which of its line's matches
 * the selection is; `null` when the selection is not a match (upstream `He`).
 */
export function selectionFind(
	{column, text, lineText}: LineSelection,
	options: FindOptions,
):
{
	query: string;
	ordinal: number;
} | null
{
	if (text.trim() === "" || text.length > PREFILL_LIMIT) return null;
	const query = options.regexp ? escapeRegExp(text) : text;
	const ordinal = (fileFindMatcher(query, options)?.(lineText) ?? []).findIndex(([start]) => start === column);
	return ordinal === -1
		? null
		:
			{
				query,
				ordinal,
			};
}

/** Everything the find bar's status text depends on. */
export interface FindStatus
{
	query: string;
	/** The query is not a valid regular expression. */
	invalid: boolean;
	/** The pattern took too long, so the search gave up. */
	refused: boolean;
	/** The zero-based current match, or -1 when no match is current. */
	index: number;
	count: number;
	/** The scan paused before the end of the file. */
	partial: boolean;
	/** Some lines still wait for the regexp worker. */
	waiting: boolean;
	/** A regexp scan skipped lines over `REGEXP_LINE_LIMIT`. */
	longLines: boolean;
	/** What to say with no matches when the search left something out, or `null` when it left nothing out. */
	leftOut: string | null;
}

/** The find bar's status text (upstream c5cf26fff `rt`). A `+` marks a total that may be too low. */
export function findStatusText(status: FindStatus, locale: string): string
{
	const {query, invalid, refused, index, count, partial, waiting, longLines, leftOut} = status;
	if (query === "") return "";
	if (invalid) return "Invalid regular expression";
	if (refused) return "Search took too long. Try a simpler pattern.";
	if (count > 0)
	{
		const numberFormat = new Intl.NumberFormat(locale);
		const more = count >= FILE_MATCH_LIMIT || partial || waiting || longLines || leftOut !== null;
		return `${numberFormat.format(index + 1)} of ${numberFormat.format(Math.min(count, FILE_MATCH_LIMIT))}${more ? "+" : ""}`;
	}
	if (waiting) return "";
	if (partial) return "Search paused. Select Next match to continue.";
	if (longLines) return "Long lines not searched";
	return leftOut ?? "No results";
}
