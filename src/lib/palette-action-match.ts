/**
 * Upstream's typed-action matcher, ported onto the same Fuse.js 7.0.0. The palette body (`c2771e1f6`) builds
 * `xf(actions, [{name:"descriptionLower",weight:.7},{name:"hintsLower",weight:.3}])`, whose search is the
 * `c2b74c150` Fuse wrapper: threshold .2, ignoreLocation, minMatchCharLength 1, values and query folded by `fC`.
 * One matcher serves every action row: registry actions, navigation and session commands alike.
 */
import Fuse from "fuse.js";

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
];

/* Upstream's `fC`: fold Latin/Greek/Cyrillic diacritics, lowercase, and undo the Turkish dotted-I split. */
function fold(text: string): string
{
	return text
		.normalize("NFD")
		.replace(/\p{Mn}+/gu, "")
		.toLowerCase()
		.replaceAll("i̇", "i");
}

/* Upstream's `getFn` wrapper caps every indexed string at 2000 characters before folding. */
function foldValue(value: string | readonly string[]): string | string[]
{
	return typeof value === "string" ? fold(value.slice(0, 2000)) : value.map((entry) => fold(entry.slice(0, 2000)));
}

/**
 * The items whose label or keywords match `query`, best Fuse score first with ties in their original order, like
 * upstream's `uf` taking `e(n).map(e=>e.item)` straight from the search. An empty query keeps them all, in order.
 */
export function matchPaletteActions<T extends PaletteActionText>(items: readonly T[], query: string): T[]
{
	const pattern = fold(query.trim());
	if (pattern === "") return [...items];
	const haystacks: Haystack<T>[] = items.map((item) => (
	{
		item,
		descriptionLower: item.label.toLowerCase(),
		hintsLower: (item.keywords ?? []).map((keyword) => keyword.toLowerCase()),
	}));
	const fuse = new Fuse(
		haystacks,
		{
			keys: KEYS,
			threshold: 0.2,
			ignoreLocation: true,
			minMatchCharLength: 1,
			getFn: (haystack, path) => foldValue(Fuse.config.getFn(haystack, path)),
		},
	);
	return fuse.search(pattern).map((result) => result.item.item);
}
