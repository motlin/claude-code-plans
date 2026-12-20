import type {z} from "zod";

import type {PaneKind, SidePanelTabsSchema} from "./pane-layout";

/**
 * Upstream bcb2865eb1's side panel group: one tile whose strip holds pane tabs, then the closable launcher tab
 * (`launcherTab`, "Open a view") when present. `active` names the shown tab, `"launcher"` for the launcher.
 * `hidden` marks a panel the Side panel toggle hid (upstream `toggleSidePanel`), which keeps its tabs for the
 * next show; a panel closed any other way is gone.
 */
export type SidePanelTabs = z.infer<typeof SidePanelTabsSchema>;

/** The strip order: pane tabs, then the launcher tab last (upstream appends `{id: "launcher"}`). */
export function stripTabs(side: SidePanelTabs): PaneKind[]
{
	return side.launcher ? [...side.tabs, "launcher"] : [...side.tabs];
}

/** Upstream `addSidePanelLauncherTab`: adds the launcher tab, or shows the one already there. */
export function withLauncherTab(side: SidePanelTabs | null): SidePanelTabs
{
	return {
		tabs: side?.tabs ?? [],
		launcher: true,
		active: "launcher",
		hidden: false,
	};
}

/**
 * Opens `kind` as a tab and shows it. A pick made from the launcher tab turns the launcher into that pane, as
 * upstream's launcher does; a pick from the + menu leaves the launcher tab where it is.
 */
export function pickTab(side: SidePanelTabs | null, kind: PaneKind): SidePanelTabs
{
	const base = side ?? withLauncherTab(null);
	return {
		tabs: base.tabs.includes(kind) ? base.tabs : [...base.tabs, kind],
		launcher: base.launcher && base.active !== "launcher",
		active: kind,
		hidden: false,
	};
}

/**
 * Upstream `toggleSidePane` opens a closed pane as a tile, and every tile outside an arrangement is a side panel
 * tab (`Xn`, c5c731b2f): a pane shortcut adds its pane as the shown tab and leaves the launcher tab in place.
 */
export function addTab(side: SidePanelTabs | null, kind: PaneKind): SidePanelTabs
{
	return {
		tabs: side === null || side.tabs.includes(kind) ? (side?.tabs ?? [kind]) : [...side.tabs, kind],
		launcher: side?.launcher ?? false,
		active: kind,
		hidden: false,
	};
}

/**
 * The tabs whose panes are registered, as upstream's `Xn` keeps only tabs with a tile: a stored tab whose pane
 * the session no longer offers drops out, and the shown tab falls back to the last tab, else the launcher. Null
 * once nothing is left.
 */
export function registeredTabs(side: SidePanelTabs, has: (kind: PaneKind) => boolean): SidePanelTabs | null
{
	const tabs = side.tabs.filter((kind) => kind !== "launcher" && has(kind));
	if (tabs.length === side.tabs.length) return side;
	if (tabs.length === 0 && !side.launcher) return null;
	const kept = side.active === "launcher" ? side.launcher : tabs.includes(side.active);
	return {
		...side,
		tabs,
		active: kept ? side.active : (tabs.at(-1) ?? "launcher"),
	};
}

export function selectTab(side: SidePanelTabs, tab: PaneKind): SidePanelTabs
{
	if (!stripTabs(side).includes(tab)) return side;
	return {
		...side,
		active: tab,
	};
}

/**
 * Closes one tab; the shown tab hands over to the one after it, else the one before. Null once the strip is
 * empty, which closes the panel.
 */
export function closeTab(side: SidePanelTabs, tab: PaneKind): SidePanelTabs | null
{
	const strip = stripTabs(side);
	const index = strip.indexOf(tab);
	if (index === -1) return side;
	const rest = strip.filter((id) => id !== tab);
	if (rest.length === 0) return null;
	const active = side.active === tab ? (rest[index] ?? rest[index - 1] ?? rest[0]) : side.active;
	if (active === undefined) return null;
	return {
		tabs: side.tabs.filter((id) => id !== tab),
		launcher: side.launcher && tab !== "launcher",
		active,
		hidden: side.hidden,
	};
}

export function hideSidePanel(side: SidePanelTabs): SidePanelTabs
{
	return {
		...side,
		hidden: true,
	};
}

/** What the toggle shows: a hidden panel's tabs as they were, else a fresh launcher. */
export function showSidePanel(side: SidePanelTabs | null): SidePanelTabs
{
	return side?.hidden === true
		?
			{
				...side,
				hidden: false,
			}
		: withLauncherTab(null);
}

/**
 * One strip tab's box along the tablist, in px from the list's start edge (the right edge in RTL). `start` and `end`
 * leave out the stretch already laid on the tabs (`own`, upstream's `data-vtb-stretch`), so a stretch never feeds back
 * into the next measure.
 */
export interface TabSpan
{
	id: PaneKind;
	start: number;
	end: number;
	own: number;
}

export interface OverflowInput
{
	spans: readonly TabSpan[];
	active: PaneKind;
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
	hidden: PaneKind[];
	/** The spare px each tab left in the window gets, so the strip reaches its end with no gap. */
	stretch: ReadonlyMap<PaneKind, number>;
}

const NO_STRETCH: ReadonlyMap<PaneKind, number> = new Map();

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
	const stretch = new Map<PaneKind, number>();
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
