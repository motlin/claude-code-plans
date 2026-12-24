/**
 * Upstream's typed-action matcher. The palette body (`c55826209`) searches the actions with
 * `[{name:"descriptionLower",weight:.7},{name:"hintsLower",weight:.3}]` through upstream's in-house bitap scorer
 * (`c2b74c150`, 2026-12-19) and its shared hook, ported as `createPaletteFilter`: threshold .2, values and query
 * folded, rows whose label match starts at 0 listed first, and the hook's digit, Hangul and long-prompt rules. One matcher serves every action row: registry actions, navigation and session
 * commands alike.
 */
import {createPaletteFilter} from "./palette-matcher";

export interface PaletteActionText
{
	label: string;
	keywords?: readonly string[] | undefined;
}

interface Haystack<T>
{
	item: T;
	descriptionLower: string;
	hintsLower: string[];
}

const KEYS = [
	{
		name: "descriptionLower",
		weight: 0.7,
	},
	{
		name: "hintsLower",
		weight: 0.3,
	},
] as const;

/**
 * The items whose label or keywords match `query`: label-starts-with rows first, each group best score first with
 * ties in their original order. An empty query keeps them all, in order.
 */
export function matchPaletteActions<T extends PaletteActionText>(items: readonly T[], query: string): T[]
{
	if (query.trim() === "") return [...items];
	const haystacks: Haystack<T>[] = items.map((item) => (
	{
		item,
		descriptionLower: item.label.toLowerCase(),
		hintsLower: (item.keywords ?? []).map((keyword) => keyword.toLowerCase()),
	}));
	return createPaletteFilter(haystacks, KEYS)(query).map((result) => result.item.item);
}
