import type {z} from "zod";

import
{
	closePane,
	holdsTab,
	type PaneKind,
	PaneKindSchema,
	type PaneLayoutState,
	renameTile,
	type SidePanelTabsSchema,
	type TileId,
} from "./pane-layout";

/**
 * Upstream bcb2865eb1's side panel: the main group is the `launcher` tile, whose strip holds pane tabs, and `groups`
 * are the tabs torn out of it into tiles of their own. The main group has a tab whenever another group exists: the
 * first group takes its tile over when its last tab goes, where upstream leaves the main group out. `active` names the shown tab, or
 * `"launcher"` while the panel is empty and lists what it can show. Upstream's strip gets no tab for that list
 * (checked live 2026-12-21). `hidden` marks a panel the Side panel toggle hid (upstream `toggleSidePanel`), which
 * keeps its tabs for the next show; a panel closed any other way is gone.
 */
export type SidePanelTabs = z.infer<typeof SidePanelTabsSchema>;

/** A group of tabs torn out of the main strip. Its tile keeps its name while its front changes, so nothing remounts. */
export type SidePanelGroup = SidePanelTabs["groups"][number];

/** Upstream `toggleSidePanel` with nothing open: an empty strip over the pane list. */
export function emptySidePanel(): SidePanelTabs
{
	return {
		tabs: [],
		order: [],
		active: "launcher",
		hidden: false,
		groups: [],
	};
}

/** The group torn out of the main strip that holds `tab`. */
export function groupOf(side: SidePanelTabs, tab: string): SidePanelGroup | null
{
	return side.groups.find((group) => group.tabs.some((kind) => kind === tab)) ?? null;
}

/** The tile whose strip holds `tab`. */
export function tileOfTab(side: SidePanelTabs, tab: PaneKind): PaneKind
{
	return groupOf(side, tab)?.tile ?? "launcher";
}

/** The panel as the strip in `tile` sees it: its own tabs and the one it shows. */
export function stripIn(side: SidePanelTabs, tile: PaneKind): SidePanelTabs
{
	const group = side.groups.find((other) => other.tile === tile);
	return group === undefined
		? side
		:
			{
				...side,
				tabs: group.tabs,
				active: group.front,
			};
}

/** The pane `tile` shows: the front tab of a strip's tile, else the tile's own pane. */
export function paneShownIn(side: SidePanelTabs | null, tile: PaneKind): PaneKind
{
	if (side === null) return tile;
	const holdsStrip = tile === "launcher" || side.groups.some((group) => group.tile === tile);
	return holdsStrip ? stripIn(side, tile).active : tile;
}

/** The stored order without the panes that are no longer tabs, so one opened again goes last. */
function withOrder(side: SidePanelTabs): SidePanelTabs
{
	return {
		...side,
		order: side.order.filter((id) => holdsTab(side, paneOfStripId(id).pane)),
	};
}

/** Adds `tab`, in no strip yet, after the others in the group that holds `at` (the main one without it) and shows it. */
function attachTab(side: SidePanelTabs, tab: PaneKind, at: PaneKind | undefined): SidePanelTabs
{
	const into = at === undefined ? null : groupOf(side, at);
	if (into === null)
		return {
			...side,
			tabs: [...side.tabs, tab],
			active: tab,
		};
	return {
		...side,
		groups: side.groups.map((group) =>
			group === into
				?
					{
						...group,
						tabs: [...group.tabs, tab],
						front: tab,
					}
				: group,
		),
	};
}

/** Opens `kind` as a tab, after the ones already in the strip that holds `at` (the main one without it), and shows it. */
export function pickTab(side: SidePanelTabs | null, kind: PaneKind, at?: PaneKind): SidePanelTabs
{
	const panel = side ?? emptySidePanel();
	return {
		...(holdsTab(panel, kind) ? selectTab(panel, kind) : attachTab(panel, kind, at)),
		hidden: false,
	};
}

/**
 * Takes `tab` out of its strip, whose shown tab hands over to the one after it, else the one before. A group goes with
 * its last tab, and the first group takes over a main strip left empty.
 */
function withoutTab(side: SidePanelTabs, tab: PaneKind): SidePanelTabs
{
	const strip = groupOf(side, tab);
	const before = strip?.tabs ?? side.tabs;
	const tabs = before.filter((id) => id !== tab);
	const front = (shown: PaneKind) => (shown === tab ? (tabs[before.indexOf(tab)] ?? tabs.at(-1) ?? shown) : shown);
	if (strip !== null)
	{
		const shown = front(strip.front);
		return withOrder(
			{
				...side,
				groups: side.groups.flatMap((group) =>
					group === strip
						? tabs.length === 0
							? []
							: [
									{
										tile: group.tile === tab ? shown : group.tile,
										front: shown,
										tabs,
									},
								]
						: [group],
				),
			},
		);
	}
	const [first, ...groups] = side.groups;
	if (tabs.length === 0 && first !== undefined)
		return withOrder(
			{
				...side,
				tabs: first.tabs,
				active: first.front,
				groups,
			},
		);
	return withOrder(
		{
			...side,
			tabs,
			active: front(side.active),
		},
	);
}

/** A tile that goes with the last tab of its strip (`to` is null), or takes another name. */
export interface TileStep
{
	from: PaneKind;
	to: PaneKind | null;
}

/** What taking `closing` out of their strips does to the panel's tiles, in order. */
export function tileStepsWithout(side: SidePanelTabs, closing: readonly PaneKind[]): TileStep[]
{
	const steps: TileStep[] = [];
	let panel = side;
	for (const tab of closing)
	{
		const strip = groupOf(panel, tab);
		const rest = withoutTab(panel, tab);
		if (strip !== null)
		{
			const heir = strip.tabs.find((id) => id !== tab);
			if (heir === undefined)
				steps.push(
					{
						from: strip.tile,
						to: null,
					},
				);
			else if (strip.tile === tab)
				steps.push(
					{
						from: tab,
						to: tileOfTab(rest, heir),
					},
				);
		}
		else if (panel.tabs.every((id) => id === tab))
		{
			steps.push(
				{
					from: "launcher",
					to: null,
				},
			);
			const [first] = panel.groups;
			if (first !== undefined)
				steps.push(
					{
						from: first.tile,
						to: "launcher",
					},
				);
		}
		panel = rest;
	}
	return steps;
}

/** Takes `closing` out of the layout's tiles, step for step with the tabs. */
export function tilesWithout(
	side: SidePanelTabs,
	closing: readonly PaneKind[],
): (state: PaneLayoutState) => PaneLayoutState
{
	return (state) =>
		tileStepsWithout(side, closing).reduce(
			(next, {from, to}) => (to === null ? closePane(next, from) : renameTile(next, from, to)),
			state,
		);
}

/** Tears `tab` out into a group of its own (upstream `tileSidePanelTab`); a strip's only tab already has its tile. */
export function tileTab(side: SidePanelTabs, tab: PaneKind): SidePanelTabs
{
	if (!holdsTab(side, tab) || stripIn(side, tileOfTab(side, tab)).tabs.length === 1) return side;
	const rest = withoutTab(side, tab);
	return {
		...rest,
		order: side.order,
		groups: [
			...rest.groups,
			{
				tile: tab,
				front: tab,
				tabs: [tab],
			},
		],
	};
}

/**
 * Puts `tab` in the strip that holds `at`, or the main one without it, and shows it there (upstream
 * `untileSidePanelPane`). A pane with a tile of its own outside the panel becomes a tab the same way.
 */
export function untileTab(side: SidePanelTabs, tab: PaneKind, at?: PaneKind): SidePanelTabs
{
	if (at !== undefined && !holdsTab(side, at)) throw new Error(`No side panel strip holds ${at}`);
	const into = at === undefined ? "launcher" : tileOfTab(side, at);
	if (holdsTab(side, tab) && tileOfTab(side, tab) === into) return selectTab(side, tab);
	return {
		...attachTab(holdsTab(side, tab) ? withoutTab(side, tab) : side, tab, at),
		order: side.order,
	};
}

/**
 * The tile that takes focus over when `closed` goes and its tabs live on in the panel (upstream's `focusHeirOf`): the one
 * its tab joined, else the one that kept its group's other tabs, else the main one. Null for any other tile.
 */
export function focusHeirOf(
	previous: SidePanelTabs | null,
	side: SidePanelTabs | null,
	closed: TileId,
): PaneKind | null
{
	if (side === null || side.hidden || closed === "chat") return null;
	const group = previous?.groups.find((other) => other.tile === closed);
	const heir = [closed, ...(group?.tabs ?? [])].find((tab) => holdsTab(side, tab));
	if (heir !== undefined) return tileOfTab(side, heir);
	return group === undefined ? null : "launcher";
}

/**
 * The tabs whose panes are registered, as upstream's `Xn` keeps only tabs with a tile: a stored tab whose pane
 * the session no longer offers drops out, and the shown tab falls back to the last tab. A group whose tile is not
 * `placed` gives its tabs back to the main strip; one that only lost the pane its tile is named after stays. With no
 * tab left, a shown panel is empty and a hidden one is gone.
 */
export function registeredTabs(
	side: SidePanelTabs,
	has: (kind: PaneKind) => boolean,
	placed: (tile: PaneKind) => boolean,
): SidePanelTabs | null
{
	const isTab = (kind: PaneKind) => kind !== "launcher" && has(kind);
	const isPlaced = (group: SidePanelGroup) => group.tabs.some(isTab) && placed(group.tile);
	if (side.tabs.every(isTab) && side.groups.every((group) => isPlaced(group) && group.tabs.every(isTab))) return side;
	const groups = side.groups.filter(isPlaced).map((group) =>
	{
		const tabs = group.tabs.filter(isTab);
		return {
			...group,
			tabs,
			front: tabs.includes(group.front) ? group.front : (tabs.at(-1) ?? group.tile),
		};
	});
	const loose = side.groups.filter((group) => !isPlaced(group)).flatMap((group) => group.tabs);
	const tabs = [...side.tabs, ...loose].filter(isTab);
	const last = tabs.at(-1);
	if (last === undefined && groups.length === 0) return side.hidden ? null : emptySidePanel();
	return withOrder(
		{
			...side,
			tabs,
			active: tabs.includes(side.active) ? side.active : (last ?? "launcher"),
			groups,
		},
	);
}

/** The groups whose tile is named after a pane no longer registered, each with a tab of its own to be named after. */
export function staleGroupNames(
	side: SidePanelTabs,
	has: (kind: PaneKind) => boolean,
	taken: readonly PaneKind[],
): Array<
{
	from: PaneKind;
	to: PaneKind;
}>
{
	return side.groups.flatMap(({tile, tabs}) =>
	{
		const heir = has(tile) ? undefined : tabs.find((tab) => has(tab) && !taken.includes(tab));
		return heir === undefined
			? []
			: [
					{
						from: tile,
						to: heir,
					},
				];
	});
}

/** Names the group in the tile `from` after `to`, keeping its tabs. */
export function renameGroup(side: SidePanelTabs, from: PaneKind, to: PaneKind): SidePanelTabs
{
	return {
		...side,
		groups: side.groups.map((group) =>
			group.tile === from
				?
					{
						...group,
						tile: to,
					}
				: group,
		),
	};
}

/** Shows `tab` in the strip that holds it. */
export function selectTab(side: SidePanelTabs, tab: PaneKind): SidePanelTabs
{
	const strip = groupOf(side, tab);
	if (strip !== null)
		return {
			...side,
			groups: side.groups.map((group) =>
				group === strip
					?
						{
							...group,
							front: tab,
						}
					: group,
			),
		};
	if (!side.tabs.includes(tab)) return side;
	return {
		...side,
		active: tab,
	};
}

/**
 * Closes one tab; the shown tab hands over to the one after it, else the one before. Null once no tab is left,
 * which closes the panel; closing `"launcher"` so closes an empty panel and leaves one with tabs alone.
 */
export function closeTab(side: SidePanelTabs, tab: PaneKind): SidePanelTabs | null
{
	const rest = withoutTab(side, tab);
	return rest.tabs.length === 0 && rest.groups.length === 0 ? null : rest;
}

/**
 * Closes several tabs of one strip at once and shows `front`, or the strip's last tab left when `front` was one of them.
 * Null once no tab is left, which closes the panel.
 */
export function closeTabs(side: SidePanelTabs, closing: readonly PaneKind[], front: PaneKind): SidePanelTabs | null
{
	const strip = holdsTab(side, front) ? stripIn(side, tileOfTab(side, front)).tabs : side.tabs;
	const shown =
		strip.includes(front) && !closing.includes(front) ? front : strip.findLast((tab) => !closing.includes(tab));
	const rest = closing.reduce(withoutTab, side);
	if (rest.tabs.length === 0 && rest.groups.length === 0) return null;
	return shown === undefined ? rest : selectTab(rest, shown);
}

/**
 * Stores the strip's new order after a move (upstream's `Bp`, cd96f2f13). A pane shown only by its pages keeps a place
 * of its own after the last of them, and one that publishes no pages now keeps the places its pages had. The panes of
 * the panel's other strips keep theirs.
 */
export function orderStrip(side: SidePanelTabs, strip: readonly string[]): SidePanelTabs
{
	const panes = strip.map((id) => paneOfStripId(id).pane);
	const order = strip.flatMap((id, index) =>
	{
		const pane = paneOfStripId(id).pane;
		if (panes.lastIndexOf(pane) !== index) return [id];
		if (panes.indexOf(pane) === index && id === pane)
			return [...side.order.filter((stored) => stored !== pane && paneOfStripId(stored).pane === pane), id];
		return strip.includes(pane) ? [id] : [id, pane];
	});
	const sorted = (tabs: readonly PaneKind[]) =>
		tabs.every((tab) => panes.includes(tab)) ? tabs.toSorted((a, b) => panes.indexOf(a) - panes.indexOf(b)) : tabs;
	return {
		...side,
		tabs: sorted(side.tabs),
		order: [...order, ...side.order.filter((id) => !panes.includes(paneOfStripId(id).pane))],
		groups: side.groups.map((group) => (
		{
			...group,
			tabs: sorted(group.tabs),
		})),
	};
}

/** A strip a dragged tab can join, by the front `data-side-panel-strip` names, with its box widened to its tile. */
export interface StripBox
{
	at: string;
	left: number;
	right: number;
	top: number;
	bottom: number;
}

/** How far past the strip it is over a dragged tab still counts as over it. */
export const STRIP_SLOP_PX = 12;

/** The strip under a dragged tab; the one it is over already (`held`) reaches a little further (upstream's slop). */
export function stripAt(
	strips: readonly StripBox[],
	{
		x,
		y,
	}:
	{
		x: number;
		y: number;
	},
	held: string | null,
): string | null
{
	const over = strips.find(({at, left, right, top, bottom}) =>
	{
		const slop = at === held ? STRIP_SLOP_PX : 0;
		return x >= left - slop && x <= right + slop && y >= top - slop && y <= bottom + slop;
	});
	return over?.at ?? null;
}

/** A strip tab's laid box while a tab is dragged, in px from the list's left edge. */
export interface TabBox
{
	id: string;
	left: number;
	width: number;
}

/**
 * Where a dragged tab is and which tab's place it would take (upstream's `Zn`, cfe7c4b3b): the tabs between make room
 * by its width and the gap. A tab gives way once the dragged one covers 5/8 of it, or 3/8 for the one it is `over`
 * already, so a small move back does not undo it. `left` is held between the first and the last box.
 */
export function dragOver(
	boxes: readonly TabBox[],
	dragged: string,
	left: number,
	gap: number,
	over: string,
):
{
	left: number;
	over: string;
	/** The px each box moves, in the boxes' order. */
	shifts: number[];
}
{
	const own = boxes.find((box) => box.id === dragged);
	if (own === undefined) throw new Error(`The dragged tab ${dragged} is not in the strip`);
	let target = own;
	const shifts = boxes.map((box) =>
	{
		if (box === own) return 0;
		const covered = box.left > own.left ? left + own.width - box.left : box.left + box.width - left;
		if (covered < box.width * (box.id === over ? 0.375 : 0.625)) return 0;
		if (Math.abs(box.left - own.left) > Math.abs(target.left - own.left)) target = box;
		return Math.sign(own.left - box.left) * (own.width + gap);
	});
	const first = Math.min(...boxes.map((box) => box.left));
	const last = Math.max(...boxes.map((box) => box.left + box.width - own.width));
	return {
		left: Math.min(last, Math.max(first, left)),
		over: target.id,
		shifts,
	};
}

/** The tab menu's rows that close more than their own tab. */
export type CloseRow = "others" | "toRight" | "all";

/**
 * The strip ids a tab menu row closes (upstream's `um` and `dm`, cd96f2f13), none when the menu leaves the row out:
 * only tabs that can close count, and Close all tabs needs two of them.
 */
export function closeRowTargets(
	strip: readonly string[],
	row: CloseRow,
	id: string,
	closable: (id: string) => boolean,
): string[]
{
	const from = strip.indexOf(id);
	const targets = strip.filter(
		(tab, index) => closable(tab) && (row === "all" || (row === "others" ? index !== from : index > from)),
	);
	return row === "all" && targets.length < 2 ? [] : targets;
}

/**
 * The strip index one step takes a tab to (upstream's `Bn`, cfe7c4b3b). Undefined at either end, and when the tab or
 * the one it would pass is fixed or in the More tabs menu.
 */
export function stepTarget(
	strip: readonly string[],
	id: string,
	step: -1 | 1,
	{
		hidden,
		fixed,
	}:
	{
		hidden: readonly string[];
		fixed: (id: string) => boolean;
	},
): number | undefined
{
	const target = strip.indexOf(id) + step;
	const neighbour = strip[target];
	if (neighbour === undefined || [id, neighbour].some((tab) => fixed(tab) || hidden.includes(tab))) return undefined;
	return target;
}

export function hideSidePanel(side: SidePanelTabs): SidePanelTabs
{
	return {
		...side,
		hidden: true,
	};
}

/** What the toggle shows: a hidden panel's tabs as they were, else an empty panel. */
export function showSidePanel(side: SidePanelTabs | null): SidePanelTabs
{
	return side?.hidden === true
		?
			{
				...side,
				hidden: false,
			}
		: emptySidePanel();
}

/** The panes whose own tabs join the strip, and what their pages' strip ids start with (upstream's `It`). */
const PANE_PAGE_PREFIX: Partial<Record<PaneKind, string>> =
{
	files: "file:",
	terminal: "term:",
	"side-chat": "chat:",
};

/** The tabs a paged pane publishes to the strip, in the pane's own order. */
export interface PanePages
{
	tabs: ReadonlyArray<
	{
		id: string;
		label: string;
	}>;
	activeId: string | null;
	/** Keeps the pane's own tab ahead of its pages while one of them is active. */
	showPaneTab: boolean;
}

/**
 * The place of a strip id in the stored order (upstream's `vs`, c03935b01): a page the order misses takes the
 * place its pane's own tab has there, else goes after the pane's last page; anything else it misses goes last.
 */
function placeInOrder(id: string, order: readonly string[]): number
{
	const stored = order.indexOf(id);
	if (stored !== -1) return stored;
	const {pane, page} = paneOfStripId(id);
	if (page === null) return order.length;
	const own = order.indexOf(pane);
	if (own !== -1) return own - 0.5;
	const lastPage = order.findLastIndex((other) => paneOfStripId(other).pane === pane);
	return lastPage === -1 ? order.length : lastPage + 0.5;
}

/**
 * The strip's ids in the stored `order`, with each paged pane's pages in the pane's place until a move puts them
 * elsewhere (upstream `Mg`, cd96f2f13). The pane's own tab shows while no page is active or the pane asks for it, else
 * only the pages do. The places a pane's pages hold are filled in the pane's own order (upstream's `Hp`).
 */
export function flattenStrip(
	stripIds: readonly PaneKind[],
	order: readonly string[],
	pages: Partial<Record<PaneKind, PanePages>>,
): string[]
{
	const flat = stripIds.flatMap((kind) =>
	{
		const prefix = PANE_PAGE_PREFIX[kind];
		const paged = pages[kind];
		if (prefix === undefined || paged === undefined || paged.tabs.length === 0) return [kind];
		const ids = paged.tabs.map((tab) => `${prefix}${tab.id}`);
		return paged.activeId === null || paged.showPaneTab ? [kind, ...ids] : ids;
	});
	const pagesOf = (pane: PaneKind) =>
		flat.filter((id) =>
		{
			const at = paneOfStripId(id);
			return at.pane === pane && at.page !== null;
		});
	const left = new Map(stripIds.map((kind) => [kind, pagesOf(kind)]));
	return flat
		.toSorted((a, b) => placeInOrder(a, order) - placeInOrder(b, order))
		.map((id) =>
		{
			const {pane, page} = paneOfStripId(id);
			return page === null ? id : (left.get(pane)?.shift() ?? id);
		});
}

/** The strip id of the shown tab: the shown pane's active page, else the pane's own tab. */
export function shownStripId(shown: PaneKind, pages: Partial<Record<PaneKind, PanePages>>): string
{
	const prefix = PANE_PAGE_PREFIX[shown];
	const activeId = pages[shown]?.activeId ?? null;
	return prefix === undefined || activeId === null ? shown : `${prefix}${activeId}`;
}

/** The pane a strip id belongs to, and the page it names there; a pane's own tab names none. */
export function paneOfStripId(id: string):
{
	pane: PaneKind;
	page: string | null;
}
{
	for (const pane of PaneKindSchema.options)
	{
		const prefix = PANE_PAGE_PREFIX[pane];
		if (prefix !== undefined && id.startsWith(prefix))
			return {
				pane,
				page: id.slice(prefix.length),
			};
	}
	return {
		pane: PaneKindSchema.parse(id),
		page: null,
	};
}

/**
 * One strip tab's box along the tablist, in px from the list's start edge (the right edge in RTL). `start` and `end`
 * leave out the stretch already laid on the tabs (`own`, upstream's `data-vtb-stretch`), so a stretch never feeds back
 * into the next measure.
 */
export interface TabSpan
{
	/** The tab's strip id. */
	id: string;
	start: number;
	end: number;
	own: number;
}

export interface OverflowInput
{
	spans: readonly TabSpan[];
	active: string;
	/** The tablist's width. */
	width: number;
	/** The More tabs button's width plus the strip's gap while it is shown, which the list gets back without it. */
	overflowRoom: number;
	/** The list's laid scroll offset now, along the start edge. */
	scrolled: number;
}

export interface OverflowLayout
{
	/** The laid scroll offset to set, along the start edge. */
	scroll: number;
	hidden: string[];
	/** The spare px each tab left in the window gets, so the strip reaches its end with no gap. */
	stretch: ReadonlyMap<string, number>;
}

const NO_STRETCH: ReadonlyMap<string, number> = new Map();

/**
 * Upstream's vtb overflow window (`q`, cfe7c4b3b, as the side panel strip runs it: no own widths, so no edge-tab cut).
 * When the tabs run past the tablist, the list keeps its scroll snapped to a tab start and moves it only as far as
 * the shown tab needs: a shown tab past the end brings its end into view at the first tab start that allows, one
 * wider than the strip lines its end up with the strip's end. Every tab not wholly inside the window goes to the More
 * tabs menu, except the shown tab, and the spare px between the last tab left and the strip's end (never as much as
 * the next tab's width) is shared out among the tabs left.
 */
export function overflowWindow({spans, active, width, overflowRoom, scrolled}: OverflowInput): OverflowLayout
{
	const last = spans.at(-1);
	if (last === undefined || last.end <= width + overflowRoom + 1)
		return {
			scroll: 0,
			hidden: [],
			stretch: NO_STRETCH,
		};
	// The first tab start that brings `end` into view without passing `before`, else the exact offset.
	const fit = (end: number, before: number) =>
	{
		const least = Math.max(0, Math.ceil(end - width));
		const first = spans.find((span) => span.start >= least && span.start <= before);
		return first === undefined ? least : Math.round(first.start);
	};
	let scroll = 0;
	let laidBefore = 0;
	for (const span of spans)
	{
		if (span.start + laidBefore <= scrolled + 1) scroll = Math.round(span.start);
		laidBefore += span.own;
	}
	scroll = Math.min(scroll, fit(last.end, last.end));
	const shown = spans.find((span) => span.id === active);
	if (shown !== undefined && shown.end > scroll + width + 1) scroll = fit(shown.end, shown.start);
	else if (shown !== undefined && shown.start < scroll - 1)
		scroll = Math.max(Math.round(shown.start), Math.ceil(shown.end - width));
	const windowEnd = scroll + width;
	const pastEnd = (span: TabSpan) => span.end > windowEnd + 1;
	const before = (span: TabSpan) => span.end <= scroll + 1;
	const left = spans.filter((span) => span.start >= scroll - 1 && !pastEnd(span));
	const lastLeft = left.at(-1);
	const stretch = new Map<string, number>();
	if (lastLeft !== undefined)
	{
		const next = spans[spans.indexOf(lastLeft) + 1];
		const spare = Math.min(
			Math.floor(windowEnd - lastLeft.end),
			next === undefined ? Infinity : next.end - lastLeft.end - 2,
		);
		const each = Math.floor(spare / left.length);
		const extra = spare - each * left.length;
		left.forEach((span, index) =>
		{
			const px = each + (index < extra ? 1 : 0);
			if (px > 0) stretch.set(span.id, px);
		});
	}
	return {
		scroll: scroll + spans.reduce((sum, span) => (before(span) ? sum + span.own : sum), 0),
		hidden: spans.filter((span) => span.id !== active && (before(span) || pastEnd(span))).map((span) => span.id),
		stretch: stretch.size > 0 ? stretch : NO_STRETCH,
	};
}
