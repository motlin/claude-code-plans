import type {PaneKind} from "./pane-layout";

/**
 * Upstream bcb2865eb1's side panel group: one tile whose strip holds pane tabs, then the closable launcher tab
 * (`launcherTab`, "Open a view") when present. `active` names the shown tab, `"launcher"` for the launcher.
 * `hidden` marks a panel the Side panel toggle hid (upstream `toggleSidePanel`), which keeps its tabs for the
 * next show; a panel closed any other way is gone.
 */
export interface SidePanelTabs
{
	tabs: readonly PaneKind[];
	launcher: boolean;
	active: PaneKind;
	hidden: boolean;
}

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
