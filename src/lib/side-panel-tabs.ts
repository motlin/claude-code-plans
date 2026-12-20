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

/** One strip tab's box along the tablist, in px from the list's start edge. */
export interface TabSpan
{
	id: PaneKind;
	start: number;
	end: number;
}

/**
 * Upstream's vtb overflow window (`q`, cfe7c4b3b): when the tabs run past the tablist, the list scrolls tab by tab
 * just far enough to keep the shown tab in view, and every tab not wholly inside the window goes to the More tabs
 * menu. The shown tab never does, even when it is wider than the strip.
 */
export function overflowWindow(
	spans: readonly TabSpan[],
	active: PaneKind,
	width: number,
):
{
	scroll: number;
	hidden: PaneKind[];
}
{
	const last = spans.at(-1);
	if (last === undefined || last.end <= width + 1)
		return {
			scroll: 0,
			hidden: [],
		};
	const shown = spans.find((span) => span.id === active);
	const first =
		shown === undefined || shown.end <= width + 1
			? undefined
			: (spans.find((span) => span.start <= shown.start && shown.end - span.start <= width) ?? shown);
	const scroll = first?.start ?? 0;
	return {
		scroll,
		hidden: spans
			.filter((span) => span.id !== active && (span.start < scroll - 1 || span.end > scroll + width + 1))
			.map((span) => span.id),
	};
}
