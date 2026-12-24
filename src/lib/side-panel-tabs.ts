import type {z} from "zod";

import {type PaneKind, PaneKindSchema, type SidePanelTabsSchema} from "./pane-layout";

/**
 * Upstream bcb2865eb1's side panel group: one tile whose strip holds pane tabs. `active` names the shown tab, or
 * `"launcher"` while the panel is empty and lists what it can show. Upstream's strip gets no tab for that list
 * (checked live 2026-12-21). `hidden` marks a panel the Side panel toggle hid (upstream `toggleSidePanel`), which
 * keeps its tabs for the next show; a panel closed any other way is gone.
 */
export type SidePanelTabs = z.infer<typeof SidePanelTabsSchema>;

/** Upstream `toggleSidePanel` with nothing open: an empty strip over the pane list. */
export function emptySidePanel(): SidePanelTabs
{
	return {
		tabs: [],
		order: [],
		active: "launcher",
		hidden: false,
	};
}

/** The stored order without the panes that are no longer tabs, so one opened again goes last. */
function orderFor(side: SidePanelTabs, tabs: readonly PaneKind[]): string[]
{
	return side.order.filter((id) => tabs.includes(paneOfStripId(id).pane));
}

/** Opens `kind` as a tab, after the ones already there, and shows it. */
export function pickTab(side: SidePanelTabs | null, kind: PaneKind): SidePanelTabs
{
	const tabs = side?.tabs ?? [];
	return {
		tabs: tabs.includes(kind) ? tabs : [...tabs, kind],
		order: side?.order ?? [],
		active: kind,
		hidden: false,
	};
}

/**
 * The tabs whose panes are registered, as upstream's `Xn` keeps only tabs with a tile: a stored tab whose pane
 * the session no longer offers drops out, and the shown tab falls back to the last tab. With no tab left, a shown
 * panel is empty and a hidden one is gone.
 */
export function registeredTabs(side: SidePanelTabs, has: (kind: PaneKind) => boolean): SidePanelTabs | null
{
	const tabs = side.tabs.filter((kind) => kind !== "launcher" && has(kind));
	if (tabs.length === side.tabs.length) return side;
	const last = tabs.at(-1);
	if (last === undefined) return side.hidden ? null : emptySidePanel();
	return {
		...side,
		tabs,
		order: orderFor(side, tabs),
		active: tabs.includes(side.active) ? side.active : last,
	};
}

export function selectTab(side: SidePanelTabs, tab: PaneKind): SidePanelTabs
{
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
	const index = side.tabs.indexOf(tab);
	const tabs = side.tabs.filter((id) => id !== tab);
	const last = tabs.at(-1);
	if (last === undefined) return null;
	return {
		...side,
		tabs,
		order: orderFor(side, tabs),
		active: side.active === tab ? (tabs[index] ?? last) : side.active,
	};
}

/**
 * Closes several tabs at once and shows `front`, or the last tab left when `front` was one of them. Null once no tab
 * is left, which closes the panel.
 */
export function closeTabs(side: SidePanelTabs, closing: readonly PaneKind[], front: PaneKind): SidePanelTabs | null
{
	const tabs = side.tabs.filter((id) => !closing.includes(id));
	const last = tabs.at(-1);
	if (last === undefined) return null;
	return {
		...side,
		tabs,
		order: orderFor(side, tabs),
		active: tabs.includes(front) ? front : last,
	};
}

/**
 * Stores the strip's new order after a move (upstream's `Bp`, cd96f2f13). A pane shown only by its pages keeps a place
 * of its own after the last of them, and one that publishes no pages now keeps the places its pages had.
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
	return {
		...side,
		tabs: side.tabs.toSorted((a, b) => panes.indexOf(a) - panes.indexOf(b)),
		order,
	};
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
 * The place of a strip id in the stored order (upstream's `vs`, c03935b01): a page the order misses goes after its
 * pane's last page there, anything else it misses goes last.
 */
function placeInOrder(id: string, order: readonly string[]): number
{
	const stored = order.indexOf(id);
	if (stored !== -1) return stored;
	const {pane, page} = paneOfStripId(id);
	if (page === null) return order.length;
	const lastPage = order.findLastIndex((other) => other !== pane && paneOfStripId(other).pane === pane);
	const after = lastPage === -1 ? order.indexOf(pane) : lastPage;
	return after === -1 ? order.length : after + 0.5;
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
