import {createContext, type ReactNode} from "react";

import type {PaneKind} from "../../lib/pane-layout";
import type {PanePages} from "../../lib/side-panel-tabs";

/** One of a pane's own tabs as the side panel strip draws it. */
export interface PanePageTab
{
	id: string;
	label: string;
	/** The tab's lead, drawn in the strip, outside the pane's own contexts. */
	icon: ReactNode;
	/** Muted text after the label in the tab's tooltip, e.g. the file's folder. */
	detail: string | undefined;
	/** A preview tab, which the next open replaces: italic until it is kept. */
	preview: boolean;
}

/** Upstream's pages object (`qc`, c87036da5): a pane's own tabs, and how the strip drives them. */
export interface PublishedPages extends PanePages
{
	tabs: readonly PanePageTab[];
	activate: (id: string) => void;
	close: (id: string) => void;
	/** Moves the tab one place along the pane's own order. */
	reorder: (id: string, delta: -1 | 1) => void;
	/** Keeps a preview tab open. */
	keep: (id: string) => void;
	/** The tab's right-click menu; `show` brings the pane to the front for an item that acts inside it. */
	renderTabMenuItems: (id: string, show: () => void) => ReactNode;
}

export interface PanePagesApi
{
	/** Puts the pane's pages in the strip in its place; null takes them out, which brings its own tab back. */
	register: (kind: PaneKind, pages: PublishedPages | null) => void;
	/** Whether the pane is the shown tab; one that publishes pages stays mounted, hidden, behind another tab. */
	shown: boolean;
}

/** Provided by the side panel around each of its panes; null for a pane in its own tile, which draws its own tabs. */
export const PanePagesContext = createContext<PanePagesApi | null>(null);
