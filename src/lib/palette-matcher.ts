/**
 * Upstream's in-house palette matcher (`c2b74c150`, 2026-12-19 crawl), which replaced its Fuse.js wrapper. Each
 * 32-character query window is one bitap matcher: an exact substring scores .001, otherwise a Myers bit-parallel
 * approximate-substring scan scores `edits / length` within the threshold. Scores equal Fuse 7.0.0 with
 * `ignoreLocation`; the wrapper then lists items whose first key has a match starting at 0 ahead of the rest.
 */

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

/* Fold Latin/Greek/Cyrillic diacritics, straighten curly apostrophes, lowercase, and undo the Turkish dotted-I split. */
function foldPaletteText(text: string): string
{
	return text
		.normalize("NFD")
		.replace(/\p{Mn}+/gu, "")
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
