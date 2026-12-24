/**
 * Upstream's in-house palette matcher (`c2b74c150`, 2026-12-19 crawl), which replaced its Fuse.js wrapper. Each
 * 32-character query window is one bitap matcher: an exact substring scores .001, otherwise a Myers bit-parallel
 * approximate-substring scan scores `edits / length` within the threshold. Scores equal Fuse 7.0.0 with
 * `ignoreLocation`; the wrapper then lists items whose first key has a match starting at 0 ahead of the rest.
 */

import {PALETTE_SEARCH_MAX_CHARS} from "./palette-quick-action";

export interface PaletteMatchRange
{
	start: number;
	end: number;
}

export interface PaletteSearchResult<T>
{
	item: T;
	score: number;
	matches?: Record<string, PaletteMatchRange[]>;
}

export type PaletteSearchKey<T> =
	| (keyof T & string)
	|
	  {
			name: keyof T & string;
			weight: number;
	  };

export interface PaletteSearch<T>
{
	search(query: string): PaletteSearchResult<T>[];
}

const DEFAULT_THRESHOLD = 0.2;
const WINDOW = 32;
const VALUE_CAP = 2000;

/* Upstream's `X_` class (shared-140): the precomposed characters it folds to their NFD base, one for one. */
const FOLDABLE =
	/[\u00c0-\u024f\u0386\u0388-\u0390\u03aa-\u03b0\u03ca-\u03ce\u03d3\u03d4\u0400\u0401\u0403\u0407\u040c-\u040e\u0450\u0451\u0453\u0457\u045c-\u045e\u0476\u0477\u04c1\u04c2\u04d0-\u04d3\u04d6\u04d7\u04da-\u04df\u04e2-\u04e7\u04ea-\u04f5\u04f8\u04f9\u0622-\u0626\u06c0\u06c2\u06d3\u0929\u0931\u0934\u0958-\u095f\u09dc\u09dd\u09df\u0a33\u0a36\u0a59-\u0a5b\u0a5e\u0b5c\u0b5d\u1e00-\u1fff\u212b]/g;

/* Upstream's `fi` memo, seeded with the Latin letters NFD does not decompose. */
const FOLDED = new Map<string, string>([
	["\u00D0", "d"],
	["\u00F0", "d"],
	["\u0110", "d"],
	["\u0111", "d"],
	["\u00D8", "o"],
	["\u00F8", "o"],
	["\u0126", "h"],
	["\u0127", "h"],
	["\u013F", "l"],
	["\u0140", "l"],
	["\u0141", "l"],
	["\u0142", "l"],
	["\u017F", "s"],
]);

/* Upstream's `Fk`: the first code unit of the NFD form, looked up in the seed map again, memoised. */
function foldChar(char: string): string
{
	let folded = FOLDED.get(char);
	if (folded === undefined)
	{
		const base = char.normalize("NFD")[0] ?? char;
		folded = FOLDED.get(base) ?? base;
		FOLDED.set(char, folded);
	}
	return folded;
}

/* Upstream's `uY`: fold the `X_` characters, straighten curly apostrophes, lowercase, undo the Turkish dotted-I split. */
function foldPaletteText(text: string): string
{
	return text
		.replace(FOLDABLE, foldChar)
		.replace(/[\u2018\u2019]/g, "'")
		.toLowerCase()
		.replaceAll("i\u0307", "i");
}

type WindowMatcher = (text: string, out: PaletteMatchRange[]) => number;

function windowMatcher(pattern: string, threshold: number): WindowMatcher
{
	const length = pattern.length;
	const top = 1 << (length - 1);
	const peq = new Map<number, number>();
	for (let i = 0; i < length; i++)
	{
		const code = pattern.charCodeAt(i);
		peq.set(code, (peq.get(code) ?? 0) | (top >>> i));
	}
	return (text, out) =>
	{
		let start = text.indexOf(pattern);
		if (start >= 0)
		{
			for (; start >= 0; start = text.indexOf(pattern, start + length))
				out.push(
					{
						start,
						end: start + length,
					},
				);
			return 0.001;
		}
		if (1 / length > threshold) return 1;
		let pv = -1;
		let mv = 0;
		let score = length;
		let best = length;
		for (let f = text.length - 1; f >= 0; f--)
		{
			const eq = (peq.get(text.charCodeAt(f)) ?? 0) | mv;
			const xh = (((eq & pv) + pv) ^ pv) | eq;
			const ph = mv | ~(xh | pv);
			const mh = pv & xh;
			score += ph & top ? 1 : mh & top ? -1 : 0;
			mv = (ph << 1) & xh;
			pv = (mh << 1) | ~((ph << 1) | xh);
			if (score <= best)
			{
				best = score;
				start = f;
			}
		}
		if (best / length > threshold) return 1;
		for (let c = start; c < start + length + best; c++)
			if (peq.has(text.charCodeAt(c)))
				out.push(
					{
						start: c,
						end: c + 1,
					},
				);
		return best / length;
	};
}

function mergeRanges(ranges: readonly PaletteMatchRange[]): PaletteMatchRange[]
{
	const merged: PaletteMatchRange[] = [];
	for (const range of ranges.toSorted((a, b) => a.start - b.start))
	{
		const last = merged.at(-1);
		if (last !== undefined && range.start <= last.end) last.end = Math.max(last.end, range.end);
		else
			merged.push(
				{
					...range,
				},
			);
	}
	return merged;
}

interface IndexedText
{
	key: string;
	text: string;
	weight: number;
	shortness: number;
}

interface Hit
{
	key: string;
	ranges: PaletteMatchRange[];
}

interface Scored<T>
{
	item: T;
	score: number;
	hits: Hit[];
}

function buildIndex<T>(
	items: readonly T[],
	keys: readonly
	{
		name: keyof T & string;
		weight: number;
	}[],
	threshold: number,
)
{
	const total = keys.reduce((sum, {weight}) => sum + weight, 0);
	const rows = items.map((item) =>
	{
		const texts: IndexedText[] = [];
		for (const {name, weight} of keys)
		{
			const value: unknown = item[name];
			for (const entry of Array.isArray(value) ? value : [value])
			{
				if (typeof entry === "string" || typeof entry === "number")
				{
					texts.push(
						{
							key: name,
							text: foldPaletteText(String(entry).slice(0, VALUE_CAP)),
							weight,
							shortness: 0,
						},
					);
				}
			}
		}
		return {
			item,
			texts,
		};
	});
	return (query: string): Scored<T>[] =>
	{
		const matchers: WindowMatcher[] = [];
		for (let i = 0; i < query.length; i += WINDOW)
			matchers.push(windowMatcher(query.slice(0, i + WINDOW).slice(-WINDOW), threshold));
		const scored: Scored<T>[] = [];
		for (const {item, texts} of rows)
		{
			const result: Scored<T> =
			{
				item,
				score: 1,
				hits: [],
			};
			for (const text of texts)
			{
				const ranges: PaletteMatchRange[] = [];
				let sum = 0;
				for (const matcher of matchers) sum += matcher(text.text, ranges);
				if (ranges.length > 0)
				{
					text.shortness ||= Math.round(1000 / Math.sqrt(text.text.trim().split(/\s+/).length)) / 1000;
					const field = text.text === query ? 2 ** -52 : sum / matchers.length;
					result.score *= field ** ((text.weight / total) * text.shortness);
					result.hits.push(
						{
							key: text.key,
							ranges,
						},
					);
				}
			}
			if (result.hits.length > 0) scored.push(result);
		}
		return scored.toSorted((a, b) => a.score - b.score);
	};
}

export function createPaletteSearch<T>(
	items: readonly T[],
	keys: readonly PaletteSearchKey<T>[],
	options:
	{
		threshold?: number;
	} = {},
): PaletteSearch<T>
{
	const weighted = keys.map((key) =>
		typeof key === "string"
			?
				{
					name: key,
					weight: 1,
				}
			: key,
	);
	const first = weighted[0]?.name;
	let index: ((query: string) => Scored<T>[]) | undefined;
	return {
		search(raw)
		{
			const query = foldPaletteText(raw.trim());
			if (query === "")
				return items.map((item) => (
				{
					item,
					score: 0,
				}));
			index ??= buildIndex(items, weighted, options.threshold ?? DEFAULT_THRESHOLD);
			const lead: PaletteSearchResult<T>[] = [];
			const rest: PaletteSearchResult<T>[] = [];
			for (const {item, score, hits} of index(query))
			{
				const startsFirstKey = hits.some(
					({key, ranges}) => key === first && ranges.some(({start}) => start === 0),
				);
				(startsFirstKey ? lead : rest).push(
					{
						item,
						score,
						matches: Object.fromEntries(hits.map(({key, ranges}) => [key, mergeRanges(ranges)])),
					},
				);
			}
			return [...lead, ...rest];
		},
	};
}

const TRAILING_HANGUL = /[\u3131-\u314E\uAC00-\uD7A3]$/;
const HANGUL_BASE = 44032;
const INITIALS =
	"\u3131\u3132\u3134\u3137\u3138\u3139\u3141\u3142\u3143\u3145\u3146\u3147\u3148\u3149\u314A\u314B\u314C\u314D\u314E";
/* Upstream's `x`: each final consonant's jamo, clusters spelled as two, by final index (0 is "no final"). */
const FINALS =
	" \u3131 \u3132 \u3131\u3145 \u3134 \u3134\u3148 \u3134\u314E \u3137 \u3139 \u3139\u3131 \u3139\u3141 \u3139\u3142 \u3139\u3145 \u3139\u314C \u3139\u314D \u3139\u314E \u3141 \u3142 \u3142\u3145 \u3145 \u3146 \u3147 \u3148 \u314A \u314B \u314C \u314D \u314E".split(
		" ",
	);
/* Upstream's `S`: how many following vowels a vowel can still grow into (ㅗ → ㅘㅙㅚ, ㅜ → ㅝㅞㅟ, ㅡ → ㅢ). */
const VOWEL_EXTENSIONS = new Map([
	[8, 3],
	[13, 3],
	[18, 1],
]);
const SYLLABLES_PER_VOWEL = FINALS.length;
const SYLLABLES_PER_INITIAL = 21 * SYLLABLES_PER_VOWEL;

/* Upstream's `E`: the composed syllable's index at `position`, or -1. */
function syllableAt(text: string, position: number): number
{
	const index = text.charCodeAt(position) - HANGUL_BASE;
	return index >= 0 && index < INITIALS.length * SYLLABLES_PER_INITIAL ? index : -1;
}

type SyllableMatcher = (text: string, position: number) => boolean;

function initialMatcher(jamo: string): SyllableMatcher
{
	const initial = INITIALS.indexOf(jamo);
	return (text, position) =>
	{
		const syllable = syllableAt(text, position);
		return syllable !== -1 && Math.floor(syllable / SYLLABLES_PER_INITIAL) === initial;
	};
}

/* Upstream's `D`: matches the syllables that `char`, the one still being composed, can become. */
function composingMatcher(char: string): SyllableMatcher
{
	const typed = syllableAt(char, 0);
	if (typed === -1) return initialMatcher(char);
	const final = typed % SYLLABLES_PER_VOWEL;
	if (final === 0)
	{
		const vowel = Math.floor((typed % SYLLABLES_PER_INITIAL) / SYLLABLES_PER_VOWEL);
		const end = typed + (1 + (VOWEL_EXTENSIONS.get(vowel) ?? 0)) * SYLLABLES_PER_VOWEL;
		return (text, position) =>
		{
			const syllable = syllableAt(text, position);
			return syllable >= typed && syllable < end;
		};
	}
	const jamo = FINALS[final] ?? "";
	const open = typed - final;
	/* The last consonant may turn out to start the next syllable: 갑 on the way to 가방. */
	const withoutLast = open + FINALS.indexOf(jamo.slice(0, -1));
	const startsNext = initialMatcher(jamo.slice(-1));
	return (text, position) =>
	{
		const syllable = syllableAt(text, position);
		return (
			(syllable >= open &&
				syllable < open + SYLLABLES_PER_VOWEL &&
				FINALS[syllable - open]?.startsWith(jamo) === true) ||
			(syllable === withoutLast && startsNext(text, position + 1))
		);
	};
}

/* Upstream's `A`: every token is in `text`, where the last one's final syllable may still be composing. */
function hangulTokensMatch(tokens: readonly string[], text: string): boolean
{
	return tokens.every((rawToken, index) =>
	{
		const token = foldPaletteText(rawToken);
		if (text.includes(token)) return true;
		if (index !== tokens.length - 1 || !TRAILING_HANGUL.test(token)) return false;
		const head = token.slice(0, -1);
		const matches = composingMatcher(token.slice(-1));
		for (let at = text.indexOf(head); at !== -1 && at < text.length; at = text.indexOf(head, at + 1))
			if (matches(text, at + head.length)) return true;
		return false;
	});
}

/* Upstream's `cce791111` `e`: whether the query is a pull or merge request link, with or without its scheme. */
function isPullRequestLink(query: string): boolean
{
	if (query.length > 2048) return false;
	const text = query.trim().toLowerCase();
	if (/\s/.test(text)) return false;
	const url = URL.parse(/^https?:\/\//.test(text) ? text : `https://${text}`);
	return (
		url !== null &&
		url.host.includes(".") &&
		/^(?:\/(?:v2|repos)(?!.*\/-\/))?(?:(?:\/[\w.-]+){2}\/(?:pull|cr)|(?:\/[\w.-]+){2,}\/-\/merge_requests)\/\d{1,12}(?:\/|$)/.test(
			url.pathname,
		)
	);
}

/**
 * Upstream's shared `qe` hook (`c170e20a8`): the bitap search, minus rows lacking one of the query's digit runs. A
 * query ending in Hangul also appends, at score 0, rows its last syllable can still compose into. A long prompt that
 * is not a pull request link skips the bitap search and lists only the rows containing all its words or its whole text.
 */
export function createPaletteFilter<T>(
	items: readonly T[],
	keys: readonly PaletteSearchKey<T>[],
	options:
	{
		threshold?: number;
	} = {},
): (query: string) => PaletteSearchResult<T>[]
{
	const palette = createPaletteSearch(items, keys, options);
	const valuesOf = (item: T): string[] =>
		keys.flatMap((key) => item[typeof key === "string" ? key : key.name] ?? []).map(String);
	return (query) =>
	{
		const long = query.trim().length > PALETTE_SEARCH_MAX_CHARS && !isPullRequestLink(query);
		const digitRuns = query.match(/\d+/g) ?? [];
		const found = long
			? []
			: palette.search(query).filter(({item}) =>
				{
					if (digitRuns.length === 0) return true;
					const values = valuesOf(item);
					return digitRuns.every((run) => values.some((value) => value.includes(run)));
				});
		if (!long && !TRAILING_HANGUL.test(query)) return found;

		const words = query
			.trim()
			.toLowerCase()
			.split(/[^\p{L}\p{N}]+/u)
			.filter(Boolean);
		const tokens = words.length > 0 ? words : [query];
		const composing = TRAILING_HANGUL.test(tokens.at(-1) ?? "");
		const foundItems = new Set(found.map(({item}) => item));
		const appended = items.filter((item) =>
		{
			if (foundItems.has(item)) return false;
			const values = valuesOf(item);
			const first = foldPaletteText(values[0] ?? "");
			return (
				(composing && hangulTokensMatch(tokens, first)) ||
				(long &&
					(tokens.every((token) => first.includes(foldPaletteText(token))) ||
						values.some((value) => value.includes(query))))
			);
		});
		return [
			...found,
			...appended.map((item) => (
			{
				item,
				score: 0,
			})),
		];
	};
}
