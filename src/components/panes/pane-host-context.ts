import {createContext, useCallback, useContext, useEffect, useEffectEvent, useSyncExternalStore} from "react";

import type {OpenPaneOptions, PaneKind, PaneLayoutState} from "../../lib/pane-layout";
import type {ShownPane} from "../../lib/panes-in-view";
import type {SidePanelTabs} from "../../lib/side-panel-tabs";
import type {Point, TilePress} from "./use-tile-drag";
import type {TabTearOut} from "./use-tab-tear-out";

export interface PaneHostApi
{
	layout: PaneLayoutState;
	/** The side panes in the layout, whose presence swaps the session rail out. */
	openKinds: readonly PaneKind[];
	isOpen: (kind: PaneKind) => boolean;
	/** `{unprompted: true}` marks an automatic open, which may draw over the lone chat (upstream `ND`). */
	openPane: (kind: PaneKind, options?: OpenPaneOptions) => void;
	/** Closes the panes together, so a pane that asks first holds them all with one question. */
	closePane: (...kinds: PaneKind[]) => void;
	togglePane: (kind: PaneKind) => void;
}

/** Provided by `<TileHost>`. */
export const PaneHostContext = createContext<PaneHostApi | null>(null);

export function usePaneHost(): PaneHostApi
{
	const host = useContext(PaneHostContext);
	if (host === null) throw new Error("usePaneHost must be used inside <TileHost>");
	return host;
}

/**
 * Upstream bcb2865eb1's tabbed side panel: the `launcher` tile holds a strip of pane tabs, or a pane
 * list while it has none. `panel` is null while the panel is closed or hidden.
 */
export interface SidePanelApi
{
	panel: SidePanelTabs | null;
	/** The panel the toggle hid, while its panes stay mounted out of sight. */
	parked: SidePanelTabs | null;
	/** Whether the session's stored tabs have loaded; before that `keeps` knows none and a pane must not be opened. */
	loaded: boolean;
	/** Whether `kind` is one of the panel's tabs, which it stays while the toggle hides the panel. */
	keeps: (kind: PaneKind) => boolean;
	/** Upstream `toggleSidePanel`: hides the shown panel keeping its tabs, or shows it (empty when it had none). */
	toggle: () => void;
	/**
	 * Opens `kind` as a tab of the strip that holds `at`, or the main one; a pane already open as its own tile takes
	 * focus instead, and an empty panel closes.
	 */
	openTab: (kind: PaneKind, at?: PaneKind) => void;
	/** Opens `kind` as the shown tab; how a closed pane's toggle opens it. */
	addTab: (kind: PaneKind) => void;
	selectTab: (tab: PaneKind) => void;
	/** Closing the last tab closes the panel. */
	closeTab: (tab: PaneKind) => void;
	/** Closes several tabs at once and shows `front`, if it is left. `strip` stores a new order too, as `orderStrip` does. */
	closeTabs: (tabs: readonly PaneKind[], front: PaneKind, strip?: readonly string[]) => void;
	/**
	 * Stores the strip's order after a move: the ids of every tab in it, a paged pane's pages included. Shows `front` in
	 * the same step, since a `selectTab` right after would still start from the old order.
	 */
	orderStrip: (strip: readonly string[], front?: PaneKind) => void;
	/** The tile whose header holds the Side panel toggle: the one in the top end corner, else the main one. */
	toggleTile: PaneKind;
	/** Whether a pane covers the tiles; a tab dragged off its strip collapses it first. */
	expanded: boolean;
	/** Carries a tab dragged off its strip, which joins another strip or gets a tile of its own. */
	tearOut: Pick<TabTearOut, "move" | "end">;
	/** Drags the tile of a strip with one pane, which has nothing to tear the pane out of. */
	dragTile: (tile: PaneKind, press: TilePress, point: Point) => void;
}

/** The side panel tile being drawn: `launcher` for the main strip, else a torn-out group's tile. */
export const SidePanelTileContext = createContext<PaneKind>("launcher");

export const SidePanelContext = createContext<SidePanelApi | null>(null);

export function useSidePanel(): SidePanelApi
{
	const side = useContext(SidePanelContext);
	if (side === null) throw new Error("useSidePanel must be used inside <TileHost>");
	return side;
}

/**
 * Provided by `<TileHost>`: ⇧⌘\'s toggle, which collapses the expanded pane or
 * expands the focused (else last open) one. Returns false when no pane is open.
 */
export const PaneExpandToggleContext = createContext<() => boolean>(() => false);

export function usePaneExpandToggle(): () => boolean
{
	return useContext(PaneExpandToggleContext);
}

/**
 * Provided by `<TileHost>`: ⌘\'s close, which closes the shown pane of the focused tile, else of the expanded one, the
 * side panel or the last open tile. Returns false when no pane is open.
 */
export const PaneCloseShownContext = createContext<() => boolean>(() => false);

export function usePaneCloseShown(): () => boolean
{
	return useContext(PaneCloseShownContext);
}

/** The pane host, or null outside a `<TileHost>` (e.g. a transcript shown on its own). */
export function useOptionalPaneHost(): PaneHostApi | null
{
	return useContext(PaneHostContext);
}

/**
 * Asked before a pane closes. Returns true to hold the close; the pane then runs `proceed` if the person agrees, by
 * when it must no longer hold.
 */
export type PaneCloseGuard = (proceed: () => void) => boolean;

export interface PaneCloseGuards
{
	register: (kind: PaneKind, guard: PaneCloseGuard) => () => void;
	/** Whether the guard of one of `kinds` holds their close. */
	hold: (kinds: readonly PaneKind[], proceed: () => void) => boolean;
}

export function createPaneCloseGuards(): PaneCloseGuards
{
	const guards = new Map<PaneKind, PaneCloseGuard>();
	return {
		register: (kind, guard) =>
		{
			guards.set(kind, guard);
			return () =>
			{
				if (guards.get(kind) === guard) guards.delete(kind);
			};
		},
		hold: (kinds, proceed) => kinds.some((kind) => guards.get(kind)?.(proceed) === true),
	};
}

/** Provided by `<TileHost>`. */
export const PaneCloseGuardsContext = createContext<PaneCloseGuards | null>(null);

/** Lets the pane hold its own close while it is mounted; does nothing outside a `<TileHost>`. */
export function usePaneCloseGuard(kind: PaneKind, guard: PaneCloseGuard): void
{
	const guards = useContext(PaneCloseGuardsContext);
	const latest = useEffectEvent(guard);
	useEffect(() => guards?.register(kind, (proceed) => latest(proceed)), [guards, kind]);
}

/** The panes that show a file, upstream's `file` and `diff`. */
export type FilePaneKind = "files" | "changes";

export function isFilePaneKind(kind: PaneKind): kind is FilePaneKind
{
	return kind === "files" || kind === "changes";
}

/** The file each pane shows, outside React state so that a diff scrolling past files re-renders only what names them. */
export interface PaneFiles
{
	subscribe: (listener: () => void) => () => void;
	get: (kind: FilePaneKind) => string | null;
	publish: (kind: FilePaneKind, path: string | null) => void;
}

export function createPaneFiles(): PaneFiles
{
	const paths = new Map<FilePaneKind, string | null>();
	const listeners = new Set<() => void>();
	const get = (kind: FilePaneKind) => paths.get(kind) ?? null;
	return {
		subscribe: (listener) =>
		{
			listeners.add(listener);
			return () =>
			{
				listeners.delete(listener);
			};
		},
		get,
		publish: (kind, path) =>
		{
			if (get(kind) === path) return;
			paths.set(kind, path);
			for (const listener of listeners) listener();
		},
	};
}

/** Provided by `<TileHost>`. */
export const PaneFilesContext = createContext<PaneFiles | null>(null);

/** Tells the host which file the pane shows, until the pane unmounts; does nothing outside a `<TileHost>`. */
export function usePaneFilePublisher(kind: FilePaneKind): (path: string | null) => void
{
	const paneFiles = useContext(PaneFilesContext);
	useEffect(
		() => () =>
		{
			paneFiles?.publish(kind, null);
		},
		[paneFiles, kind],
	);
	return useCallback(
		(path: string | null) =>
		{
			paneFiles?.publish(kind, path);
		},
		[paneFiles, kind],
	);
}

const subscribeToNothing = () => () =>
{
};

/** The path of the file `kind` shows, or null for a pane that shows none. */
export function usePaneFile(kind: PaneKind | null): string | null
{
	const paneFiles = useContext(PaneFilesContext);
	return useSyncExternalStore(
		paneFiles?.subscribe ?? subscribeToNothing,
		() => (paneFiles !== null && kind !== null && isFilePaneKind(kind) ? paneFiles.get(kind) : null),
		() => null,
	);
}

/** Provided by `<TileHost>`: reads the panes on screen beside the chat at the moment of the call; none outside a host. */
export const ShownPanesContext = createContext<() => readonly ShownPane[]>(() => []);

/** Upstream `At`'s placeholder context: "Ask Claude about {file}" while the message box floats over a file. */
export const BoxFileLabelContext = createContext<string | undefined>(undefined);

/** Upstream's `data-chat-beside-pane` on `.epitaxy-chat-panel`, present while a line-mode tile sits beside the chat. */
export interface ChatPanelAttributes
{
	"data-chat-beside-pane"?: "";
}

/** Provided by the chat tile, so the chat panel inside carries upstream's `.epitaxy-chat-panel` attributes. */
export const ChatPanelContext = createContext<ChatPanelAttributes>({});

export function useChatPanelAttributes(): ChatPanelAttributes
{
	return useContext(ChatPanelContext);
}
