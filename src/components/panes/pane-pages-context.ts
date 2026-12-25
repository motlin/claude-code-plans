import {createContext, type ReactNode, useContext, useLayoutEffect} from "react";

import type {PaneKind} from "../../lib/pane-layout";
import type {PanePages} from "../../lib/side-panel-tabs";

/** One of a pane's own tabs as the side panel strip draws it. */
export interface PanePageTab
{
	id: string;
	label: string;
	/** The name Rename gave the tab, which its rename field opens with; absent while `label` is automatic. */
	name?: string;
	/** The tab's lead, drawn in the strip, outside the pane's own contexts; the pane's own icon when undefined. */
	icon: ReactNode;
	/** Muted text after the label in the tab's tooltip, e.g. the file's folder. */
	detail: string | undefined;
	/** A preview tab, which the next open replaces: italic until it is kept. */
	preview: boolean;
	/** What the tab is doing, e.g. "Working", for screen readers after the label. */
	status?: string;
	/** A tab the pane keeps first, such as the terminal's Claude: it cannot be closed, moved or renamed. */
	pinned?: true;
}

/** Upstream's pages object (`qc`, c87036da5): a pane's own tabs, and how the strip drives them. */
export interface PublishedPages extends PanePages
{
	tabs: readonly PanePageTab[];
	activate: (id: string) => void;
	/**
	 * Moves focus from the shown tab into its page, on Enter, Space or a tap and after a rename ended by key. Without it
	 * a press opens the tab's menu, and focus stays on the tab after a rename.
	 */
	reselect?: (id: string) => void;
	close: (id: string) => void;
	/**
	 * Closes several tabs with one question at most, then shows `show`; null leaves the pane its own choice.
	 * `onDeclined` runs when the person answers no, which closes none of them.
	 */
	closeMany: (ids: readonly string[], show: string | null, onDeclined: () => void) => void;
	/** Closes the pane's own tab from beside its pages, which shows a page; without it, closing that tab closes the pane. */
	closePaneTab?: () => void;
	/** Shows the pane's own tab in place of the shown page, once the pane is in front; absent when no page is covered. */
	openPaneTab?: () => void;
	/** Picking the pane from the + menu now puts its own tab in place of the shown page, so the strip adds it last. */
	canOpenPaneTab?: boolean;
	/** Closing the last page while it is shown, with no pane tab beside it, closes the pane instead of bringing its own tab back. */
	closesWithLastPage?: true;
	/** Moves the tab `delta` places along the pane's own order. */
	reorder: (id: string, delta: number) => void;
	/** Keeps a preview tab open. */
	keep?: (id: string) => void;
	/** Renames the tab, in place in the strip. */
	rename?: (id: string, name: string) => void;
	/** Adds a tab to the pane, from the strip's + menu. */
	create?:
	{
		label: string;
		disabled: boolean;
		run: () => void;
	};
	/** The pane's own header controls, which the side panel's header shows while the pane is in front. */
	headerActions?: ReactNode;
	/** The pane's own rows in the tab's menu, after the strip's close and Rename rows; `show` brings the pane to the front for an item that acts inside it. */
	renderTabMenuItems: (id: string, show: () => void) => ReactNode;
}

export interface PanePagesApi
{
	/** Puts the pane's pages in the strip in its place; null takes them out, which brings its own tab back. */
	register: (kind: PaneKind, pages: PublishedPages | null) => void;
	/**
	 * Whether the pane is in sight: the shown tab of a panel that is not hidden. One that publishes pages stays mounted
	 * behind another tab, and every mounted pane stays so while the Side panel toggle hides the panel.
	 */
	shown: boolean;
	/** Whether the Side panel toggle hid the panel. */
	panelHidden: boolean;
}

/** Provided by the side panel around each of its panes; null for a pane in its own tile, which draws its own tabs. */
export const PanePagesContext = createContext<PanePagesApi | null>(null);

/** Keeps `pages` published to the side panel's strip while the pane is one of its tabs; memoize them. */
export function usePublishPages(kind: PaneKind, pages: PublishedPages | null): void
{
	const register = useContext(PanePagesContext)?.register;
	useLayoutEffect(() =>
	{
		if (register === undefined) return undefined;
		register(kind, pages);
		return () =>
		{
			register(kind, null);
		};
	}, [register, kind, pages]);
}
