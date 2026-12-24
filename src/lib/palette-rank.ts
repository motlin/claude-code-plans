// Upstream's typed-palette ordering (c74dd5c13 `B`/`we`, cf6507c5a `xd`/`Cd`) and organic cap (c2771e1f6 `fg`).

/** Upstream's `maxOrganicItems` for the default entrypoint: `Zn = K==="search" ? 25 : 7`. */
export const PALETTE_MAX_ORGANIC_ITEMS = 7;
/** Upstream's `$d`: the cap for each of local and fetched rows under a filter predicate. */
export const PALETTE_FILTERED_MAX_ITEMS = 25;

/** Upstream's ranks: 0-2 from `paletteRank`, 3 for a fuzzy-only session row. */
export type PaletteRank = 0 | 1 | 2 | 3;

/** Upstream's `xd`: split on non letters/digits, else the whole query as one token. */
export function paletteTokens(query: string): string[]
{
	const normalized = query.trim().toLowerCase();
	if (normalized === "") return [];
	const tokens = normalized.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
	return tokens.length > 0 ? tokens : [normalized];
}

/** Upstream's `We`: every token is in the lowercased label, is the PR number, or is "pr" beside the PR number. */
function tokensMatchLabel(normalizedLabel: string, tokens: readonly string[], prNumber: number | undefined): boolean
{
	const pr = prNumber === undefined ? undefined : String(prNumber);
	return (
		tokens.length > 0 &&
		tokens.every(
			(token) =>
				normalizedLabel.includes(token) ||
				token === pr ||
				(pr !== undefined && token === "pr" && tokens.includes(pr)),
		)
	);
}

/** Upstream's `we`: 0 for a label prefix, 1 when every token is in the label (or names the PR), else 2. */
export function paletteRank(label: string, query: string, tokens: readonly string[], prNumber?: number): PaletteRank
{
	const normalized = label.trim().toLowerCase();
	if (normalized.startsWith(query.trim().toLowerCase())) return 0;
	return tokensMatchLabel(normalized, tokens, prNumber) ? 1 : 2;
}

/** Upstream's `ns`: the two characters around a hit's start when it falls inside a word (a camelCase hump does not). */
const INSIDE_WORD = /^(?:\p{LC}\p{Ll}|\p{Lu}\p{Lu}|\p{N}\p{N})/u;

/** Upstream's `rs`: a prefix label that is not the whole query, or a token found only inside words, sorts later in its rank. */
export function paletteWeaker(
	label: string,
	query: string,
	tokens: readonly string[],
	rank: PaletteRank,
	prNumber?: number,
): boolean
{
	if (rank === 0) return label.trim().toLowerCase() !== query.trim().toLowerCase();
	if (rank !== 1) return false;
	const text = prNumber !== undefined && tokens.includes(String(prNumber)) ? `${label} pr ${prNumber}` : label;
	const normalized = text.toLowerCase();
	return !tokens.every((token) =>
	{
		let index = normalized.indexOf(token);
		while (index > 0 && INSIDE_WORD.test(text.slice(index - 1, index + 1)))
		{
			index = normalized.indexOf(token, index + 1);
		}
		return index !== -1;
	});
}

interface PaletteRowOrder
{
	weaker: boolean;
	archived: boolean;
	mtime: string;
}

/** Upstream's `Ic` order inside one rank: stronger matches first, then unarchived, then newest. */
export function comparePaletteRows(left: PaletteRowOrder, right: PaletteRowOrder): number
{
	return (
		Number(left.weaker) - Number(right.weaker) ||
		Number(left.archived) - Number(right.archived) ||
		Date.parse(right.mtime) - Date.parse(left.mtime)
	);
}

/**
 * Upstream's literal session pass (c170e20a8 `et`): the title or PR number first, else the folder or branch
 * holding every token, returned as `foundBy`. `null` when nothing matches.
 */
export function matchPaletteSession(
	session:
	{
		title: string;
		projectName: string;
		gitBranch?: string | undefined;
		pr?:
			|
			  {
					number: number;
			  }
			| undefined;
	},
	tokens: readonly string[],
):
{
	foundBy?: string;
} | null
{
	if (tokens.length === 0) return null;
	if (tokensMatchLabel(session.title.toLowerCase(), tokens, session.pr?.number)) return {};
	const foundBy = [session.projectName, session.gitBranch].find((name) =>
	{
		const normalized = name?.toLowerCase();
		return normalized !== undefined && tokens.every((token) => normalized.includes(token));
	});
	return foundBy === undefined
		? null
		:
			{
				foundBy,
			};
}

/** Upstream's `B` order: rank-0 actions, rank-0 rows, rank-1 actions, rank-1 rows, rank-2 actions, rank-2 rows, fuzzy rows. */
export function interleaveByRank<
	A extends
	{
		rank: PaletteRank;
	},
	R extends
	{
		rank: PaletteRank;
	},
>(actions: readonly A[], rows: readonly R[]): (A | R)[]
{
	const ranks: PaletteRank[] = [0, 1, 2, 3];
	return ranks.flatMap((rank) => [
		...actions.filter((action) => action.rank === rank),
		...rows.filter((row) => row.rank === rank),
	]);
}

/**
 * Upstream's `B` walk + `Ne = xe.slice(0, max(0, m − Ae − Te))`: keep `cap` counted items, then let fetched rows
 * fill the remainder. Uncounted (queryOnly) items are always kept. Local-only: yielding items (fuzzy-only rows, which
 * sort last) take only the slots that fetched rows leave.
 */
export function capOrganic<T, F>(
	ordered: readonly T[],
	fetched: readonly F[],
	cap: number,
	uncounted: (item: T) => boolean,
	yielding: (item: T) => boolean,
):
{
	kept: T[];
	fetched: F[];
}
{
	const kept: T[] = [];
	let counted = 0;
	for (const item of ordered)
	{
		if (yielding(item)) continue;
		if (uncounted(item))
		{
			kept.push(item);
		}
		else if (counted < cap)
		{
			kept.push(item);
			counted++;
		}
	}
	const keptFetched = fetched.slice(0, cap - counted);
	return {
		kept: [...kept, ...ordered.filter(yielding).slice(0, cap - counted - keptFetched.length)],
		fetched: keptFetched,
	};
}
