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

const DEFAULT_FIND_OPTIONS: FindOptions =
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
}

const REGEXP_LINE_LIMIT = 1000;

const STARTS_WITH_WORD = /^[\p{L}\p{N}_]/u;
const ENDS_WITH_WORD = /[\p{L}\p{N}_]\p{M}*$/u;

/**
 * Lowercase text without moving any offset: "İ" is the one letter whose lowercase
 * is longer, so it stays, and "Σ" folds the same at the end of a word as inside it.
 */
function foldCase(text: string): string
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
function findPattern(query: string, options: FindOptions): RegExp | null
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

function lineMatcher(isRegExp: boolean, match: (line: string) => [number, number][]): FindMatcher
{
	return Object.assign(
		match,
		{
			isRegExp,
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
	{
		if (options.regexp && line.length > REGEXP_LINE_LIMIT) return [];
		return [...line.matchAll(pattern)]
			.filter((match) => match[0] !== "")
			.map((match) => [match.index, match.index + match[0].length]);
	});
}

/** Every match of `query` in `text` with the default options. */
export function findMatches(text: string, query: string): FindRange[]
{
	const matcher = fileFindMatcher(query, DEFAULT_FIND_OPTIONS);
	if (matcher === null) return [];
	return matcher(text).map(([start, end]) => (
	{
		start,
		end,
	}));
}

/**
 * The global index of each line's first match, so a mounted source row can
 * number its matches without the rest of the file being in the DOM.
 */
export function lineMatchOffsets(
	content: string,
	query: string,
):
{
	offsets: number[];
	total: number;
}
{
	const offsets: number[] = [];
	let total = 0;
	for (const line of content.split("\n"))
	{
		offsets.push(total);
		total += findMatches(line, query).length;
	}
	return {
		offsets,
		total,
	};
}

/** The find bar counter for the zero-based `active` match. */
export function findCounterText(active: number, total: number): string
{
	return total === 0 ? "No results" : `${active + 1} of ${total}`;
}

/** The next (1) or previous (-1) match index, wrapping around. */
export function stepMatch(active: number, total: number, direction: 1 | -1): number
{
	if (total === 0) return 0;
	return (active + direction + total) % total;
}

/** The one-based line holding match `index`, given `lineMatchOffsets` offsets. */
export function lineOfMatch(offsets: readonly number[], index: number): number
{
	let low = 0;
	let high = offsets.length - 1;
	while (low < high)
	{
		const middle = Math.ceil((low + high) / 2);
		if ((offsets[middle] ?? 0) <= index) low = middle;
		else high = middle - 1;
	}
	return low + 1;
}

/** The first match on or after one-based `line`, wrapping to the first match. */
export function firstMatchFromLine(
	{
		offsets,
		total,
	}:
	{
		offsets: readonly number[];
		total: number;
	},
	line: number,
): number
{
	const offset = offsets[line - 1];
	return offset === undefined || offset >= total ? 0 : offset;
}
