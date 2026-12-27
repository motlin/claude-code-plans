import
{
	Component,
	createContext,
	useCallback,
	useContext,
	useEffect,
	useEffectEvent,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	type CSSProperties,
	type FocusEvent as ReactFocusEvent,
	type KeyboardEvent as ReactKeyboardEvent,
	type MouseEvent as ReactMouseEvent,
	type PointerEvent as ReactPointerEvent,
	type ReactNode,
	type RefObject,
} from "react";
import {createPortal, flushSync} from "react-dom";
import {X} from "lucide-react";

import {useCodeThemeVars} from "../../hooks/use-code-theme-background";
import {useShortcut, useShortcutKeys} from "../../hooks/use-shortcut";
import {useTileScreens, type AskedForTile} from "../../hooks/use-tile-screens";
import {popTaskAgent} from "../../lib/background-task-focus";
import {NeedsInputButton} from "../needs-input-button";
import {codeSurfaceStyle} from "./code-surface";
import {PaneChromeHeader} from "./deferred-pane-status";
import {keepFocusOnPress} from "./keep-focus-on-press";
import {PaneCornersContext} from "./pane-corners-context";
import {PANE_CLOSE_CONTROL_CLASS, PANE_PLAIN_TITLE_CLASS, PaneHeaderRow} from "./pane-header-row";
import {PaneCrashBoundary} from "./pane-crash-boundary";
import
{
	closePane,
	closePanes,
	chatBesidePane,
	CHAT_OVERFLOW_MIN_PX,
	CHAT_SHELL_PADDING,
	collapsePane,
	defaultPaneLayout,
	expandPane,
	movePaneToEdge,
	paneAtEdge,
	fitPhoneLayout,
	phoneScreens,
	type PhoneScreens,
	focusNeighbour,
	focusPane,
	hiddenWhileExpanded,
	holdsTab,
	isDiffTile,
	isNodeHidden,
	leftEdgeTiles,
	loadChangesScope,
	loadLastPaneFlex,
	loadPaneLayout,
	loadSidePanelTabs,
	minTileSize,
	openPane,
	overlayTile,
	PaneIdSchema,
	paneKindOf,
	parseTileId,
	rememberPaneFlex,
	reopenAtDefault,
	resizeDivider,
	resolveFlexes,
	resolveTileLayout,
	saveLastPaneFlex,
	savePaneLayout,
	saveSidePanelTabs,
	settleOverlay,
	syncOverlayPaneFlex,
	tileFloor,
	rowEndOnlyTileIds,
	tileShellEdges,
	togglePane,
	topCornerTile,
	topEdgeTiles,
	updatePhoneView,
	wideRowTopPadding,
	type Direction,
	type LayoutNode,
	type OpenPaneOptions,
	type PaneId,
	type PaneKind,
	type PaneLayoutState,
	renameTile,
	type ResolvedNode,
	type StackNode,
	type TileId,
	type TileShellEdges,
} from "../../lib/pane-layout";
import {OVERLAY_SPLIT, overlayFit, overlaySpareWidth} from "../../lib/pane-overlay-fit";
import type {ShownPane} from "../../lib/panes-in-view";
import {siblingMovedAhead, TileContentHosts} from "../../lib/tile-content-hosts";
import
{
	applyTileDrop,
	dropIndicatorOutset,
	KEYBOARD_MOVE_KEYS,
	keyboardTileMove,
	stackDropFeedback,
	stackRectKey,
	wrapDropEdge,
	type DropEdge,
	type KeyboardPreviewSide,
	type TileDropTarget,
} from "../../lib/tile-drop";
import {usePhoneScreens, usePhoneSheet} from "../../lib/use-phone-sheet";
import {announce} from "../../lib/live-announcer";
import
{
	closeTab,
	closeTabs,
	emptySidePanel,
	focusHeirOf,
	groupOf,
	hideSidePanel,
	orderStrip,
	paneShownIn,
	pickTab,
	registeredTabs,
	renameGroup,
	selectTab,
	showSidePanel,
	type SidePanelGroup,
	type SidePanelTabs,
	staleGroupNames,
	stripIn,
	tileOfTab,
	tilesWithout,
	tileStepsWithout,
	type TabMove,
	tabMoves,
	tileTab,
	untileTab,
} from "../../lib/side-panel-tabs";
import {WIDE_TITLE_ROW, type WideTitleRowVariant} from "../../lib/wide-title-row";
import {CdsButton} from "../ui/button";
import {Tooltip} from "../ui/tooltip";
import {BOX_ROOM_SCROLL_CLASS} from "./pane-classes";
import {boxFileLabel, useBoxFile} from "./box-file-label";
import {morphBoxColumn} from "./box-morph";
import {FloatingBoxState} from "./floating-box-state";
import {type FloatingBoxView, MessageBoxOverlay} from "./message-box-overlay";
import {PaneLayoutPopover} from "./pane-layout-popover";
import
{
	BoxFileLabelContext,
	ChatPanelContext,
	PaneCloseGuardsContext,
	PaneCloseShownContext,
	PaneExpandToggleContext,
	PaneFilesContext,
	ShownPanesContext,
	PaneHostContext,
	SidePanelContext,
	SidePanelTileContext,
	createPaneCloseGuards,
	createPaneFiles,
	isFilePane,
	useSidePanel,
	type ChatPanelAttributes,
	type PaneHostApi,
	type SidePanelApi,
} from "./pane-host-context";
import {type PaneDefinition, type PaneDefinitions, usePaneDefinitions} from "./pane-registry";
import {TileHiddenContext} from "./tile-hidden-context";
import {TileRowEndContext} from "./tile-row-end-context";
import type {StripDrop} from "./strip-drop";
import {useTabTearOut} from "./use-tab-tear-out";
import {TILE_DRAG_LIFT_PX, type TilePress, useTileDrag} from "./use-tile-drag";
import {WideTitleRowContext, type WideTitleRowSlot} from "./wide-title-row-context";

/** Upstream `--tiles-gap`, mirrored by the reducer's gap maths. */
const TILE_GAP_PX = 12;
const RESIZE_STEP_PX = 16;
const RESIZE_STEP_LARGE_PX = 64;
/**
 * From 600px to 640px a phone keeps the split: a side pane holds its 280px minimum beside the chat, whose slot goes
 * down to 100px while its shell keeps 320px. Narrower, each takes a full-height screen (`phoneScreens`).
 */
const PHONE_PANE_MIN_CLASS = "min-w-[280px]";
const PHONE_CHAT_MIN_CLASS = "min-w-[100px]";
/** Upstream `Ae` with no measured box: min(minTileBasePx, Infinity − 1). */
const UNMEASURED_MIN_HEIGHT_PX = 100;
/**
 * Upstream cc43287c9: the expanded pane stays in flow and fills the tiles viewport (the sidebar stays visible),
 * and every stack on its path grows to `flex: 1 1 0px` while its siblings leave the flow hidden.
 */
/** Upstream's tiles viewport inline style (bcb2865eb1, live 2026-12-19): it clips and contains its tiles. */
const VIEWPORT_STYLE =
{
	width: "100%",
	height: "100%",
	display: "flex",
	overflow: "clip",
	contain: "strict",
} as const satisfies CSSProperties;
const EXPANDED_FLEX_STYLE =
{
	flex: "1 1 0px",
} as const satisfies CSSProperties;
/**
 * Upstream ca67f2c9d `rt`: a tile kept mounted while another is expanded leaves the flow but keeps its box,
 * and content-visibility keeps its rendering state (scroll offsets) without painting it.
 */
const HIDDEN_TILE_STYLE =
{
	position: "absolute",
	inset: 0,
	visibility: "hidden",
	contentVisibility: "hidden",
	pointerEvents: "none",
} as const satisfies CSSProperties;

type LayoutUpdate = (state: PaneLayoutState) => PaneLayoutState;

/** Upstream's hide hand-off entry `He`: the hidden tile focus left, and where it landed. */
interface FocusReturn
{
	from: TileId;
	landedOn: Element | null;
}

/** Upstream `kt`: keys that alone are not input. */
const MODIFIER_KEYS: ReadonlySet<string> = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock"]);

/** Upstream `At`: a key press that counts as the user's input. */
function isUserInputKey(event: KeyboardEvent): boolean
{
	return !event.ctrlKey && !event.metaKey && !event.altKey && !MODIFIER_KEYS.has(event.key);
}

/** Upstream `keyboardPreview`: a perpendicular Move key waiting for Enter, and the split it would make. */
interface KeyboardPreview
{
	tileId: TileId;
	side: KeyboardPreviewSide;
	target: TileDropTarget;
}

/** Upstream `lastKeyboardMove`: re-keyed per move so a repeat announces again. */
interface KeyboardMoveNotice
{
	position: number;
	total: number;
	seq: number;
}

/**
 * Upstream `VPe`'s result: the pane an unprompted open draws over the lone chat, measured (`drawn`) once its layout
 * effect fits it, or still pending.
 */
interface HostOverlay
{
	tileId: PaneId;
	drawn: DrawnOverlay | null;
}

interface DrawnOverlay
{
	tileId: PaneId;
	openedAt: number;
	width: number;
	reservePx: number;
	/** The tile root's width when drawn; a 1px change settles it. */
	containerWidth: number;
}

interface InternalHost
{
	/** The new-session home (no session): the lone chat tile keeps the home's own spacing, without the shell inset. */
	draft: boolean;
	definitions: PaneDefinitions;
	/** The tiles of the tabs torn out of the side panel's main strip, also of a parked panel, and the tab each shows. */
	groupFronts: ReadonlyMap<TileId, PaneId>;
	closeTile: (tile: PaneId) => void;
	layout: PaneLayoutState;
	update: (fn: LayoutUpdate) => void;
	/** The perpendicular Move key waiting for Enter. */
	keyboardPreview: KeyboardPreview | null;
	setKeyboardPreview: (preview: KeyboardPreview | null) => void;
	announceMove: (position: number, total: number) => void;
	lastKeyboardMove: KeyboardMoveNotice | null;
	/** Upstream `dropFeedback.target`: the pointer drag's target, else the keyboard preview's. */
	dropTarget: TileDropTarget | null;
	/** Upstream's per-root content-host registry: each tile's content lives in a host its shell adopts. */
	contentHosts: TileContentHosts;
	/** The composer's movable host, docked in the chat or floated over the expanded pane. */
	messageBox: MessageBoxDock;
	/** Upstream `interaction.mode === "dragging-tile"`: the tile a Move grip drag is carrying, or null. */
	dragging: TileId | null;
	/** Upstream `dragVisualTileId`: the lifted tile, held until it settles; drives `data-tiles-moving`. */
	movingTile: TileId | null;
	startDrag: (tileId: TileId, press: TilePress) => void;
	/** Each non-root stack's element by `stackRectKey`, which the drag measures. */
	stackElements: Map<string, HTMLElement>;
	expanded: PaneId | null;
	/** Upstream `hiddenTileIds`: kept tiles other than the expanded one, mounted but inert and hidden. */
	hidden: ReadonlySet<TileId>;
	/** Each shell's line-mode edge attributes; empty outside line mode and while a tile is expanded. */
	shellEdges: ReadonlyMap<TileId, TileShellEdges>;
	/** Upstream's `rowEndIds`: the tiles whose panes get the row-end context (Automatic file column on the right). */
	rowEnd: ReadonlySet<TileId>;
	/** The pane drawn (or about to be) over the lone chat, or null. */
	overlay: HostOverlay | null;
	/** The tiles in the flow: the layout without an overlaid pane, which the chat's gutters and grip follow. */
	flowRoot: StackNode;
	/** Upstream `tFe`'s `under`: the wide title row's variant while the header is lifted into it, else null. */
	under: WideTitleRowVariant | null;
	/** Upstream's `hQ` slot for the chat tile while the wide title row is on, else null. */
	wideRow: WideTitleRowSlot | null;
	phone: boolean;
	/** The root row's children are full-height screens in a vertical scroller, with nothing to resize or drag. */
	stacked: boolean;
	/** The root row, measured when a pane opens so Changes can be sized to its minimum. */
	rootRef: RefObject<HTMLDivElement | null>;
	rootSize:
	{
		width: number;
		height: number;
	};
	/**
	 * Upstream's render map (`walkResolvedFlexes` over the measured tile container): each child's resolved
	 * flex and floors by path ("0", "1.0"). Null before the first measurement and on a phone.
	 */
	resolved: ReadonlyMap<string, ResolvedNode> | null;
	/** The pane just collapsed, whose Expand button takes focus back. */
	collapsedRef: RefObject<PaneId | null>;
	collapse: () => void;
}

/** The host's closes, and moves that remount a pane, which its guard can hold. */
interface Closes extends Pick<PaneHostApi, "closePane">, Pick<SidePanelApi, "closeTab">
{
	closeTile: (tile: PaneId) => void;
	closeAnnounced: (pane: PaneId, asTab: boolean) => void;
	placeTab: (tab: PaneId, target: TileDropTarget) => void;
	joinStrip: (tabs: readonly PaneId[], front: PaneId, drop: StripDrop) => void;
	moveTab: SidePanelApi["moveTab"];
}

/** A tab its menu moved, and the arrangement it moved in. */
interface MovedTab
{
	tab: PaneId;
	arrangement: string;
}

/** Tells two arrangements of the tiles and of `tab` among them apart. */
function arrangementOf(root: StackNode, side: SidePanelTabs, tab: PaneId): string
{
	return `${structureKey(root)}\0${tileOfTab(side, tab)}`;
}

/** Shows every tile in its place: nothing expanded, nothing drawn over the chat. */
function uncoverTiles(state: PaneLayoutState): PaneLayoutState
{
	return collapsePane(settleOverlay(state));
}

/** Puts `tile`, which may not be in the layout yet, under the side panel's main tile or flush against an edge. */
function moveTileTo(tile: PaneId, move: Exclude<TabMove, "panel">): LayoutUpdate
{
	return (state) =>
	{
		const uncovered = uncoverTiles(state);
		const placed =
			move === "below" || !tileIdsOf(uncovered.root).includes(tile)
				? applyTileDrop(
						uncovered,
						tile,
						{
							kind: "wrap",
							tileId: "launcher",
							direction: "column",
							index: 1,
						},
					)
				: uncovered;
		return move === "below" ? placed : movePaneToEdge(placed, tile, move);
	};
}

function tileIdsOf(node: LayoutNode): TileId[]
{
	return node.kind === "tile" ? [node.tileId] : node.children.flatMap(tileIdsOf);
}

function isPane(tileId: TileId): tileId is PaneId
{
	return tileId !== "chat";
}

const NO_GROUPS: readonly SidePanelGroup[] = [];

/**
 * Drops panes whose kind has no registered renderer, e.g. a persisted pane not ported yet. The tile of a side panel
 * group stays for its other tabs.
 */
function pruneUnregistered(
	state: PaneLayoutState,
	definitions: PaneDefinitions,
	groups: readonly SidePanelGroup[],
): PaneLayoutState
{
	const tiles = tileIdsOf(state.root).filter(isPane);
	const groupTiles = tiles.includes("launcher")
		? groups.filter(({tabs}) => tabs.some((tab) => definitions.has(tab))).map(({tile}) => tile)
		: [];
	return tiles
		.filter((kind) => !definitions.has(kind) && !groupTiles.includes(kind))
		.reduce(
			(acc, kind) =>
				closePane(
					acc,
					kind,
					{
						unprompted: true,
					},
				),
			state,
		);
}

/**
 * Upstream `setTileLayout(layout, resizedIds)` → `ps`: records the resized
 * root-row tiles' flex per kind (global, not per session) and passes the
 * layout through unchanged.
 */
function rememberResize(resizedIds: readonly TileId[]): LayoutUpdate
{
	return (state) =>
	{
		const lastFlex = loadLastPaneFlex();
		const next = rememberPaneFlex(state.root, resizedIds, lastFlex);
		if (next !== lastFlex) saveLastPaneFlex(next);
		return state;
	};
}

/**
 * Opens a pane, with the first split taking the kind's remembered flex. Given the tile root's measured
 * width, the result makes room for the chat (upstream `tileHost.fitOpenedLayout`).
 */
function openWithMemory(kind: PaneId, widthPx: number | undefined, options?: OpenPaneOptions): LayoutUpdate
{
	return (state) =>
		openPane(
			state,
			kind,
			loadLastPaneFlex(),
			widthPx === undefined
				? undefined
				:
					{
						widthPx,
					},
			options,
		);
}

/** Upstream `BPe`: the transcript scroller's scrollbar width, else a probe's. */
function scrollbarWidth(root: HTMLElement): number
{
	const scroller = root.querySelector<HTMLElement>("[data-session-scrollport]");
	if (scroller !== null) return scroller.offsetWidth - scroller.clientWidth;
	const probe = root.ownerDocument.createElement("div");
	probe.style.cssText =
		"position:absolute;top:0;left:0;width:100px;height:50px;overflow-y:auto;scrollbar-gutter:stable both-edges;visibility:hidden;pointer-events:none";
	root.append(probe);
	const width = probe.offsetWidth - probe.clientWidth;
	probe.remove();
	return width;
}

/** Upstream `VPe`: how far a docked session rail overhangs its parent, which the chat column's width adds. */
function railOverhang(root: HTMLElement): number
{
	const rail = root.querySelector("[data-epitaxy-rail-column]");
	const parent = rail?.parentElement ?? null;
	if (rail === null || parent === null) return 0;
	const railRect = rail.getBoundingClientRect();
	const parentRect = parent.getBoundingClientRect();
	return Math.max(0, Math.round(Math.min(parentRect.right - railRect.left, railRect.right - parentRect.left)));
}

/** Upstream c3afa59a6 `kL` style: the centred column moves half the reserve; the titlebar end and docked rail all of it. */
function overlayShiftVars(reservePx: number): CSSProperties
{
	return {
		"--epitaxy-overlay-column-shift": `${-reservePx / 2}px`,
		"--epitaxy-overlay-titlebar-shift": `${-reservePx}px`,
	};
}

function nodeTitle(node: LayoutNode, definitions: PaneDefinitions): string
{
	return tileIdsOf(node)
		.map((tileId) => (tileId === "chat" ? "Chat" : (definitions.get(tileId)?.title ?? tileId)))
		.join(", ");
}

/** A node's React key, from its tiles' content keys, so that a renamed tile keeps its slot. */
function nodeKey(node: LayoutNode, hosts: TileContentHosts): string
{
	return node.kind === "tile"
		? hosts.keyOf(node.tileId)
		: `stack:${tileIdsOf(node)
				.map((tileId) => hosts.keyOf(tileId))
				.join(",")}`;
}

/** The layout's shape without its flexes: a change re-parents or reorders tiles (upstream `Ct`'s structureKey). */
function structureKey(node: LayoutNode): string
{
	return node.kind === "tile" ? node.tileId : `${node.direction}(${node.children.map(structureKey).join(",")})`;
}

/** A null session id is the new-session draft: it keeps the default chat-only layout and never saves it. */
function usePersistedLayout(
	sessionId: string | null,
	definitions: PaneDefinitions,
	groups: readonly SidePanelGroup[],
):
{
	savedLayout: PaneLayoutState;
	saveUpdate: (fn: LayoutUpdate) => void;
	/** Renames a tile, keeping the saved panes that are not registered. */
	renameSaved: (from: PaneId, to: PaneId) => void;
	loaded: boolean;
}
{
	const [entry, setEntry] = useState<
	{
		sessionId: string | null | undefined;
		layout: PaneLayoutState;
	}>(() => (
	{
		sessionId: undefined,
		layout: defaultPaneLayout(),
	}));
	const loadedRef = useRef<PaneLayoutState | null>(null);

	useEffect(() =>
	{
		const layout = sessionId === null ? defaultPaneLayout() : loadPaneLayout(sessionId);
		loadedRef.current = layout;
		setEntry(
			{
				sessionId,
				layout,
			},
		);
	}, [sessionId]);

	useEffect(() =>
	{
		if (entry.sessionId === undefined || entry.sessionId === null || entry.layout === loadedRef.current) return;
		savePaneLayout(entry.sessionId, entry.layout);
	}, [entry]);

	const update = useCallback(
		(fn: LayoutUpdate) =>
		{
			setEntry((prev) =>
			{
				if (prev.sessionId !== sessionId) return prev;
				const shown = pruneUnregistered(prev.layout, definitions, groups);
				const next = fn(shown);
				// A no-op on the shown layout (a focus-in before the session page registers its panes) keeps the saved panes.
				return next === shown
					? prev
					:
						{
							sessionId,
							layout: next,
						};
			});
		},
		[sessionId, definitions, groups],
	);
	const renameSaved = useCallback(
		(from: PaneId, to: PaneId) =>
		{
			setEntry((prev) =>
				prev.sessionId === sessionId && tileIdsOf(prev.layout.root).includes(from)
					?
						{
							sessionId,
							layout: renameTile(prev.layout, from, to),
						}
					: prev,
			);
		},
		[sessionId],
	);

	const loaded = entry.sessionId === sessionId;
	const current = loaded ? entry.layout : defaultPaneLayout();
	const layout = useMemo(() => pruneUnregistered(current, definitions, groups), [current, definitions, groups]);
	return {
		savedLayout: layout,
		saveUpdate: update,
		renameSaved,
		loaded,
	};
}

function useElementSize(ref: RefObject<HTMLElement | null>):
{
	width: number;
	height: number;
}
{
	const [size, setSize] = useState(
		{
			width: 0,
			height: 0,
		},
	);
	useEffect(() =>
	{
		const element = ref.current;
		if (!element) return undefined;
		const measure = () =>
		{
			const {width, height} = element.getBoundingClientRect();
			setSize((prev) =>
				prev.width === width && prev.height === height
					? prev
					:
						{
							width,
							height,
						},
			);
		};
		measure();
		if (typeof ResizeObserver === "undefined") return undefined;
		const observer = new ResizeObserver(measure);
		observer.observe(element);
		return () =>
		{
			observer.disconnect();
		};
	}, [ref]);
	return size;
}

function sizeAlong(element: HTMLElement | null, direction: Direction): number
{
	if (!element) return 0;
	const rect = element.getBoundingClientRect();
	return direction === "row" ? rect.width : rect.height;
}

function stackAt(root: StackNode, path: readonly number[]): StackNode | null
{
	let node: LayoutNode = root;
	for (const index of path)
	{
		const child: LayoutNode | undefined = node.kind === "stack" ? node.children[index] : undefined;
		if (child === undefined) return null;
		node = child;
	}
	return node.kind === "stack" ? node : null;
}

function isRowStack(stack: StackNode): boolean
{
	return stack.direction === "row";
}

/**
 * Upstream `Xt`: a divider starts from the stack's resolved flexes (`xe` over its children with the reachable
 * floors and line-mode 1px gaps), or null on a phone or before the stack is measured.
 */
function dividerStartFlexes(stack: StackNode, sizePx: number, host: InternalHost): number[] | null
{
	if (host.phone || host.resolved === null || sizePx <= 0) return null;
	return resolveFlexes(
		stack.children.map((child) => child.flex),
		stack.children.map((child) => tileFloor(child, stack.direction)),
		sizePx - (stack.children.length - 1),
	);
}

function Divider({
	stack,
	path,
	index,
	sizePx,
	stackRef,
	corners,
	isDropTarget,
	host,
}: {
	stack: StackNode;
	path: readonly number[];
	index: number;
	sizePx: number;
	stackRef: RefObject<HTMLDivElement | null>;
	/** Root dividers beside this column divider, keyed by the side they meet it on. */
	corners: Partial<Record<"left" | "right", number>>;
	/** Upstream `Ot` `isDropTarget`: a drop between these children turns the grip into a full-length accent bar. */
	isDropTarget: boolean;
	host: InternalHost;
})
{
	const before = stack.children[index];
	const after = stack.children[index + 1];
	const dragRef = useRef<number | null>(null);
	const movedRef = useRef(false);
	// Upstream's `is-active`: lights the line for the whole drag (pointerdown's preventDefault rules out :active).
	const [dragging, setDragging] = useState(false);
	if (before === undefined || after === undefined) return null;

	// Upstream `Xt`: the divider works from the rendered (resolved) flexes, so the first drag pixel never jumps.
	const startFlexes = dividerStartFlexes(stack, sizePx, host);
	const flexes = startFlexes ?? stack.children.map((child) => child.flex);
	const total = flexes.reduce((sum, flex) => sum + flex, 0);
	const prefixFlex = flexes.slice(0, index).reduce((sum, flex) => sum + flex, 0);
	const beforeFlex = flexes[index] ?? before.flex;
	const afterFlex = flexes[index + 1] ?? after.flex;
	const now = Math.round(((prefixFlex + beforeFlex) / total) * 100);
	// Upstream's line mode (always on once a pane opens): 1px hairlines with a 9px vertical (7px horizontal) hit zone, not the 12px gap.
	const gapPx = 1;
	const available = sizePx - gapPx * (stack.children.length - 1);
	// The keyboard's floors (upstream `Se` without options: chat 320 along a row) bound the value; a phone keeps
	// the reducer's 320/280 floors.
	const floorOf = (node: LayoutNode) =>
		startFlexes === null
			? minTileSize(node, stack.direction)
			: node.kind === "tile" && node.tileId === "chat" && isRowStack(stack)
				? CHAT_OVERFLOW_MIN_PX
				: tileFloor(node, stack.direction);
	const bounds =
		available > 0
			?
				{
					"aria-valuemin": Math.round(
						(((prefixFlex / total) * available + floorOf(before)) / available) * 100,
					),
					"aria-valuemax": Math.round(
						((((prefixFlex + beforeFlex + afterFlex) / total) * available - floorOf(after)) / available) *
							100,
					),
				}
			: {};
	const isRow = stack.direction === "row";
	// Upstream's `isDisabled: isDraggingTile`: no divider takes focus or a pointer while a tile is carried.
	const disabled = host.dragging !== null;
	const resizedIds = [...tileIdsOf(before), ...tileIdsOf(after)];

	function resizeBy(deltaPx: number, remember = false)
	{
		const measured = sizeAlong(stackRef.current, stack.direction);
		if (measured <= 0) return;
		// A pointer drag floors the chat at its reachable 100px, a key step at its full 320px (upstream `Xt`).
		const measuredStart = dividerStartFlexes(stack, measured, host);
		const request =
			measuredStart === null
				? // The phone reducer subtracts 12px gaps; hand it the size those gaps would leave.
					{
						path,
						index,
						deltaPx,
						sizePx: measured + (TILE_GAP_PX - gapPx) * (stack.children.length - 1),
					}
				:
					{
						path,
						index,
						deltaPx,
						sizePx: measured,
						startFlexes: measuredStart,
						floor: remember ? ("full" as const) : ("reachable" as const),
					};
		host.update((state) =>
		{
			const next = resizeDivider(state, request);
			return remember ? rememberResize(resizedIds)(next) : next;
		});
	}

	function onKeyDown(event: ReactKeyboardEvent<HTMLDivElement>)
	{
		if (disabled) return;
		const decrease = isRow ? "ArrowLeft" : "ArrowUp";
		const increase = isRow ? "ArrowRight" : "ArrowDown";
		if (event.key !== decrease && event.key !== increase) return;
		event.preventDefault();
		const step = event.shiftKey ? RESIZE_STEP_LARGE_PX : RESIZE_STEP_PX;
		resizeBy(event.key === increase ? step : -step, true);
	}

	function onPointerDown(event: ReactPointerEvent<HTMLDivElement>)
	{
		if (disabled) return;
		event.preventDefault();
		event.currentTarget.setPointerCapture(event.pointerId);
		dragRef.current = isRow ? event.clientX : event.clientY;
		setDragging(true);
	}

	function onPointerMove(event: ReactPointerEvent<HTMLDivElement>)
	{
		if (dragRef.current === null) return;
		const position = isRow ? event.clientX : event.clientY;
		const delta = position - dragRef.current;
		if (delta === 0) return;
		dragRef.current = position;
		movedRef.current = true;
		resizeBy(delta);
	}

	function onPointerUp(event: ReactPointerEvent<HTMLDivElement>)
	{
		if (movedRef.current) host.update(rememberResize(resizedIds));
		movedRef.current = false;
		dragRef.current = null;
		setDragging(false);
		event.currentTarget.releasePointerCapture(event.pointerId);
	}

	// Upstream's line-mode tiles-handle sits at z-index 4 + depth (a column's divider above the root's), so
	// neighbouring tiles never paint over the hairline or its hit zone. Its `::after` hit zone is asymmetric:
	// 1px before and 6px after a column hairline, 6px above a row hairline. Mid-move the hairline drops and the
	// 1px gap takes the pane ground, as upstream's after-line shell border paints it.
	return (
		<div
			role="separator"
			tabIndex={disabled ? -1 : 0}
			{...(disabled
				?
					{
						"aria-disabled": true,
					}
				: {})}
			style={
			{
				zIndex: 4 + path.length,
				...(disabled
					?
						{
							pointerEvents: "none" as const,
						}
					: {}),
			}}
			{...(corners.left === undefined
				? {}
				:
					{
						"data-starts-at-divider": "",
					})}
			data-tile-divider
			{...(dragging
				?
					{
						"data-dragging": "",
					}
				: {})}
			aria-orientation={isRow ? "vertical" : "horizontal"}
			aria-valuenow={now}
			{...bounds}
			aria-label={`Resize ${nodeTitle(before, host.definitions)} and ${nodeTitle(after, host.definitions)}`}
			onKeyDown={onKeyDown}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={onPointerUp}
			onPointerCancel={onPointerUp}
			className={`group/divider relative flex shrink-0 touch-none items-center justify-center outline-none [[data-tiles-viewport][data-tiles-moving]_&]:bg-surface-2 ${
				isRow
					? "w-px cursor-col-resize bg-seam before:absolute before:inset-y-0 before:-left-px before:-right-[7px] touch:before:-left-1 before:content-['']"
					: "h-px cursor-row-resize bg-border-line before:absolute before:inset-x-0 before:-top-1.5 before:bottom-0 before:content-['']"
			}`}
		>
			{/* Upstream's cds-resize-line: a 1px accent line centred on the hairline, lit on hover after 60ms over 60ms and
			    at once while dragging. Keyboard focus widens it to a 3px full-length pill. A drop target renders none. */}
			{!isDropTarget && (
				<span
					aria-hidden
					data-tile-divider-line
					className={`pointer-events-none absolute ${
						isRow
							? "inset-y-0 left-1/2 w-px -translate-x-1/2 group-focus-visible/divider:w-[3px]"
							: "inset-x-0 top-1/2 h-px -translate-y-1/2 group-focus-visible/divider:h-[3px]"
					} bg-fill-accent opacity-0 transition-opacity duration-[60ms] delay-[60ms] group-hover/divider:opacity-100 group-data-dragging/divider:opacity-100 group-data-dragging/divider:delay-0 group-focus-visible/divider:opacity-100 group-focus-visible/divider:rounded-full group-focus-visible/divider:delay-0`}
				/>
			)}
			{/* Upstream's cds-resize-strip: on keyboard focus a 12px pill along the full length carries the focus ring. */}
			{!isDropTarget && (
				<span
					aria-hidden
					data-tile-divider-focus
					className={`pointer-events-none absolute hidden rounded-full shadow-focus group-focus-visible/divider:block ${
						isRow ? "inset-y-0 left-1/2 w-3 -translate-x-1/2" : "inset-x-0 top-1/2 h-3 -translate-y-1/2"
					}`}
				/>
			)}
			{/* Upstream's drop-target indicator: the full length in --tile-indicator-color at opacity 1. */}
			{isDropTarget && (
				<span
					aria-hidden
					data-tile-divider-grip
					data-tile-divider-drop-target
					className={`pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-fill-accent opacity-100 ${
						isRow ? "h-full w-[3px]" : "h-[3px] w-full"
					}`}
				/>
			)}
			{Object.entries(corners).map(([side, rootIndex]) => (
				<TileCorner
					key={side}
					side={side === "left" ? "left" : "right"}
					rootIndex={rootIndex}
					columnPath={path}
					columnIndex={index}
					columnRef={stackRef}
					host={host}
				/>
			))}
		</div>
	);
}

/**
 * Upstream's `tiles-handle-corner`: a 12x12 all-scroll grip where a column's
 * divider meets the root divider beside it, resizing both axes at once.
 */
function TileCorner({
	side,
	rootIndex,
	columnPath,
	columnIndex,
	columnRef,
	host,
}: {
	side: "left" | "right";
	rootIndex: number;
	columnPath: readonly number[];
	columnIndex: number;
	columnRef: RefObject<HTMLDivElement | null>;
	host: InternalHost;
})
{
	const dragRef = useRef<
	{
		x: number;
		y: number;
	} | null>(null);

	function onPointerDown(event: ReactPointerEvent<HTMLDivElement>)
	{
		event.preventDefault();
		event.stopPropagation();
		event.currentTarget.setPointerCapture(event.pointerId);
		dragRef.current =
		{
			x: event.clientX,
			y: event.clientY,
		};
	}

	function onPointerMove(event: ReactPointerEvent<HTMLDivElement>)
	{
		const drag = dragRef.current;
		if (drag === null) return;
		event.stopPropagation();
		const deltaX = event.clientX - drag.x;
		const deltaY = event.clientY - drag.y;
		if (deltaX === 0 && deltaY === 0) return;
		dragRef.current =
		{
			x: event.clientX,
			y: event.clientY,
		};
		const rowPx = sizeAlong(host.rootRef.current, "row");
		const columnPx = sizeAlong(columnRef.current, "column");
		if (rowPx <= 0 || columnPx <= 0) return;
		const column = stackAt(host.layout.root, columnPath);
		const rowStart = dividerStartFlexes(host.layout.root, rowPx, host);
		const columnStart = column === null ? null : dividerStartFlexes(column, columnPx, host);
		// Both axes start from the rendered flexes, as a divider drag does (upstream `Xt`).
		const resolvedRequest = (startFlexes: number[] | null) =>
			startFlexes === null
				? {}
				:
					{
						startFlexes,
						floor: "reachable" as const,
					};
		host.update((state) =>
			resizeDivider(
				resizeDivider(
					state,
					{
						path: [],
						index: rootIndex,
						deltaPx: deltaX,
						sizePx: rowPx,
						...resolvedRequest(rowStart),
					},
				),
				{
					path: columnPath,
					index: columnIndex,
					deltaPx: deltaY,
					sizePx: columnPx,
					...resolvedRequest(columnStart),
				},
			),
		);
	}

	function onPointerUp(event: ReactPointerEvent<HTMLDivElement>)
	{
		event.stopPropagation();
		if (dragRef.current !== null)
		{
			host.update((state) =>
			{
				const row = state.root.children;
				const ids = [row[rootIndex], row[rootIndex + 1]].flatMap((node) => (node ? tileIdsOf(node) : []));
				return rememberResize(ids)(state);
			});
		}
		dragRef.current = null;
		event.currentTarget.releasePointerCapture(event.pointerId);
	}

	return (
		<div
			aria-hidden
			data-tile-corner={side}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={onPointerUp}
			onPointerCancel={onPointerUp}
			className={`absolute top-0 z-10 size-3 cursor-all-scroll touch-none ${side === "left" ? "-left-3" : "-right-3"}`}
		/>
	);
}

const MOVE_HINT =
	"Arrow keys move the tile. Perpendicular arrows preview a split; press Enter to commit or Escape to cancel.";

/** Upstream `bt`: the Move grip's label while a keyboard split preview waits. */
const PREVIEW_LABELS: Readonly<Record<KeyboardPreviewSide, string>> =
{
	left: "Move left",
	right: "Move right",
	up: "Move up",
	down: "Move down",
};

/**
 * Upstream's Move grip `Tt`. A press starts a tile drag at once. Arrows, Home and End along the tile's stack move it
 * straight away; perpendicular arrows preview a split of the parent stack, Enter or Space commits and Escape cancels.
 */
function MoveHandle({tileId, title, host}: {tileId: TileId; title: string; host: InternalHost})
{
	const hintId = `pane-move-hint-${tileId}`;
	const preview = host.keyboardPreview?.tileId === tileId ? host.keyboardPreview : null;
	const active = host.dragging === tileId;

	function onKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>)
	{
		if (host.dragging !== null) return;
		if (event.key === "Enter" || event.key === " " || event.key === "Escape")
		{
			if (preview === null) return;
			event.preventDefault();
			event.stopPropagation();
			host.setKeyboardPreview(null);
			if (event.key !== "Escape") host.update((state) => applyTileDrop(state, tileId, preview.target));
			return;
		}
		if (event.metaKey || event.ctrlKey || event.altKey || !KEYBOARD_MOVE_KEYS.has(event.key)) return;
		event.preventDefault();
		const move = keyboardTileMove(host.layout.root, tileId, event.key);
		if (move?.kind === "preview")
		{
			host.setKeyboardPreview(
				{
					tileId,
					side: move.side,
					target: move.target,
				},
			);
			return;
		}
		host.setKeyboardPreview(null);
		if (move === null) return;
		host.update((state) => applyTileDrop(state, tileId, move.target));
		host.announceMove(move.position, move.total);
	}

	// Upstream names the handle for its tile while the tooltip keeps the bare verb: live 2026-11-23 "Move Chat",
	// "Move Changes", "Move Files". Upstream has no Subagents tile, so "Move Subagents" follows the same rule.
	const label = preview === null ? `Move ${title}` : PREVIEW_LABELS[preview.side];
	// Upstream seats button.tiles-drag-handle straight in the corner row, after the toolbar, with no wrapper.
	return (
		<Tooltip
			content={preview === null ? "Move" : label}
			side="bottom"
			{...(preview === null
				? {}
				:
					{
						shortcut: "enter",
						forceOpen: true,
					})}
		>
			<button
				type="button"
				aria-label={label}
				aria-describedby={hintId}
				{...(preview === null
					? {}
					:
						{
							"data-pane-editor": "",
						})}
				{...(active
					?
						{
							"data-active": "",
						}
					: {})}
				onKeyDown={onKeyDown}
				onPointerDown={(event) =>
				{
					host.setKeyboardPreview(null);
					host.startDrag(tileId, event);
				}}
				onBlur={() =>
				{
					if (preview !== null) host.setKeyboardPreview(null);
				}}
				className="tiles-drag-handle group/move absolute top-0 left-1/2 z-10 -translate-x-1/2 flex h-[9px] w-11 cursor-move touch-none items-start justify-center pt-1.5 outline-none"
			>
				{/* Upstream's tiles-drag-handle-affordance: --tile-drag-color, focus in accent, and --tile-drag-color-active
				    (fill-primary) on the grip of the tile being dragged. */}
				<span className="h-[3px] w-8 rounded-full bg-fill-grip opacity-0 transition-opacity group-hover/move:opacity-100 group-focus-visible/move:bg-accent-100 group-focus-visible/move:opacity-100 group-data-[active]/move:bg-fill-primary group-data-[active]/move:opacity-100" />
				<span id={hintId} className="sr-only">
					{MOVE_HINT}
				</span>
			</button>
		</Tooltip>
	);
}

/**
 * Upstream's viewport status: during a keyboard split preview it tells how to commit; after a keyboard move it reads
 * the tile's new position, re-keyed so a repeat announces again.
 */
function MoveStatus({host}: {host: InternalHost})
{
	const preview = host.keyboardPreview;
	const notice = host.lastKeyboardMove;
	return (
		<span role="status" className="sr-only">
			{preview === null
				? notice !== null && (
						<span key={notice.seq}>{`Tile moved to position ${notice.position} of ${notice.total}`}</span>
					)
				: `Press Enter to move ${preview.side}, or Escape to cancel.`}
		</span>
	);
}

/**
 * Upstream `kt`: a 3px accent bar on one edge of a stack or tile, `outset` outside it, above every tile and divider.
 */
function TileDropIndicator({edge, outset}: {edge: DropEdge; outset: number})
{
	const vertical = edge === "left" || edge === "right";
	return (
		<div
			aria-hidden
			data-tile-drop-indicator={edge}
			className="pointer-events-none absolute z-30 rounded-full bg-fill-accent"
			style={
			{
				[edge]: -outset,
				...(vertical
					?
						{
							top: 0,
							bottom: 0,
							width: 3,
						}
					:
						{
							left: 0,
							right: 0,
							height: 3,
						}),
			}}
		/>
	);
}

function PaneSurface({
	kind,
	surface,
	definition,
	host,
}: {
	kind: PaneId;
	/** The kind the pane is drawn as: `launcher` for a side panel group, whose tab bodies name their own panes. */
	surface: PaneId;
	definition: PaneDefinition;
	host: InternalHost;
})
{
	const expandKeys = useShortcutKeys("expand_collapse_pane");
	const closeKeys = useShortcutKeys("close_pane");
	const codeThemeVars = useCodeThemeVars();
	const isExpanded = host.expanded === kind;
	const toggleRef = useRef<HTMLButtonElement>(null);
	// An expanded pane covers the main area, so it meets both top corners.
	// So does each of a phone's screens at the top left (upstream `isTopLeft`).
	const topLeft = isExpanded || host.stacked || topCornerTile(host.layout.root, "start") === kind;
	const topRight = isExpanded || topCornerTile(host.layout.root, "end") === kind;
	const clearsToggle = topLeft && (isExpanded || host.under === null);
	const corners = useMemo(
		() => (
		{
			topLeft,
			topRight,
			clearsToggle,
		}),
		[topLeft, topRight, clearsToggle],
	);

	useEffect(() =>
	{
		if (isExpanded || host.collapsedRef.current !== kind) return;
		host.collapsedRef.current = null;
		// Only when focus fell to the body: a return to the tile the expand took focus from, or a field, keeps it.
		const active = document.activeElement;
		if (active === null || active === document.body) toggleRef.current?.focus();
	}, [isExpanded, kind, host.collapsedRef]);

	// Upstream renders no drag-line affordance on a hidden tile.
	const moveHandle =
		isExpanded || host.stacked || host.hidden.has(kind) ? null : (
			<MoveHandle tileId={kind} title={definition.title} host={host} />
		);
	// Upstream joins the pane's target ids into `resetOn`, so pointing the pane elsewhere clears a crash.
	const crashResetKey = `${kind}:${definition.resetKey ?? ""}`;

	const controls = (
		<>
			<PaneLayoutPopover
				isExpanded={isExpanded}
				phone={host.phone}
				shortcut={expandKeys.keys}
				ariaKeyShortcuts={expandKeys.ariaKeyShortcuts}
				triggerRef={toggleRef}
				onToggleExpand={() =>
				{
					if (isExpanded) host.collapse();
					else host.update((state) => expandPane(state, kind));
				}}
				atEdge={(edge) => paneAtEdge(host.layout, kind, edge)}
				onMove={(edge) =>
				{
					host.update((state) => movePaneToEdge(state, kind, edge));
				}}
			/>
			<Tooltip content="Close" shortcut={closeKeys.keys}>
				<CdsButton
					variant="ghost"
					iconOnly
					icon={<X className="h-4 w-4" />}
					aria-label="Close"
					aria-keyshortcuts={closeKeys.ariaKeyShortcuts}
					onMouseDown={keepFocusOnPress}
					onClick={() =>
					{
						host.closeTile(kind);
					}}
					className={PANE_CLOSE_CONTROL_CLASS}
				/>
			</Tooltip>
		</>
	);

	const content = definition.render(
		{
			moveHandle,
			controls,
		},
	);
	const body = <PaneCrashBoundary resetKey={crashResetKey}>{content}</PaneCrashBoundary>;

	return (
		<section
			data-pane-root
			data-pane-kind={surface}
			data-perf-region="side_pane"
			data-perf-screen={surface}
			data-focus-region="pane"
			aria-label={definition.title}
			// Upstream's line-mode tiles are flat: no radius, no card shadow (measured at 386px and 1032px, 2026-10-30),
			// and the in-flow expanded pane is flat too (cc43287c9, 2026-11-21). Every tile is upstream's Panel (shared-37
			// `RI`, 2026-12-19), grounded on surface-1; only session tiles and dialogs swap to bg-page.
			className="relative isolate flex h-full min-w-0 flex-col bg-surface-1"
			style={codeSurfaceStyle(paneKindOf(surface), codeThemeVars)}
		>
			<PaneCornersContext value={corners}>
				{definition.header === "custom" ? (
					<PaneCrashBoundary
						resetKey={crashResetKey}
						header={
							<PaneChromeHeader
								title={definition.title}
								chrome={
								{
									moveHandle,
									controls,
								}}
							/>
						}
					>
						{content}
					</PaneCrashBoundary>
				) : (
					<>
						<PaneHeaderRow
							label={definition.title}
							title={
								<span data-pane-title className={PANE_PLAIN_TITLE_CLASS}>
									{definition.title}
								</span>
							}
							actions={
								<>
									{definition.headerActions}
									{controls}
								</>
							}
							moveHandle={moveHandle}
						/>
						{/* An `ownsScroll` body is its own scroller; every other pane's sits in the shared one. */}
						<div
							data-pane-body
							className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-b-[inherit]"
						>
							{definition.ownsScroll === true ? (
								body
							) : (
								<div
									className={`h-full scroll-py-2.5 overflow-y-auto [scrollbar-gutter:stable_both-edges] ${BOX_ROOM_SCROLL_CLASS}`}
								>
									{body}
								</div>
							)}
						</div>
					</>
				)}
			</PaneCornersContext>
		</section>
	);
}

/**
 * Root dividers that meet a column divider: a column that is a root child
 * touches the divider before it (on its left) and after it (on its right).
 */
function cornersOf(path: readonly number[], host: InternalHost): Partial<Record<"left" | "right", number>>
{
	const [rootIndex, ...rest] = path;
	if (rootIndex === undefined || rest.length > 0) return {};
	const corners: Partial<Record<"left" | "right", number>> = {};
	if (rootIndex > 0) corners.left = rootIndex - 1;
	if (rootIndex < host.layout.root.children.length - 1) corners.right = rootIndex;
	return corners;
}

/**
 * Upstream `ft`'s child keys: each child's orderKey is its parent's plus a level listing every sibling's id, and its
 * aheadKey its parent's plus a level listing the siblings before it (upstream `pt`, the URI-encoded node id; a local
 * stack has no id, so its React key stands in).
 */
function childSlotKeys(stack: StackNode, orderKey: string, aheadKey: string, hosts: TileContentHosts)
{
	const ids = stack.children.map((child) => encodeURIComponent(nodeKey(child, hosts)));
	return {
		orderKey: `${orderKey}/${ids.join(",")}`,
		aheadKeys: ids.map((_, index) => `${aheadKey}/${ids.slice(0, index).join(",")}`),
	};
}

function StackView({
	stack,
	path,
	orderKey,
	aheadKey,
	host,
}: {
	stack: StackNode;
	path: readonly number[];
	orderKey: string;
	aheadKey: string;
	host: InternalHost;
})
{
	const localRef = useRef<HTMLDivElement>(null);
	const isRoot = path.length === 0;
	const ref = isRoot ? host.rootRef : localRef;
	const localSize = useElementSize(localRef);
	const size = isRoot ? host.rootSize : localSize;
	const sizePx = stack.direction === "row" ? size.width : size.height;

	const key = stackRectKey(path);
	const {stackElements, contentHosts} = host;
	useLayoutEffect(() =>
	{
		const element = localRef.current;
		if (isRoot || element === null) return undefined;
		stackElements.set(key, element);
		return () =>
		{
			if (stackElements.get(key) === element) stackElements.delete(key);
		};
	}, [isRoot, key, stackElements]);
	const feedback = stackDropFeedback(stack, path, host.dropTarget);

	const childKeys = childSlotKeys(stack, orderKey, aheadKey, contentHosts);
	const items: ReactNode[] = [];
	// Keep the expanded pane and chat on their keyed paths so their reader state survives.
	stack.children.forEach((child, index) =>
	{
		if (host.expanded === null && host.overlay === null && index > 0)
		{
			items.push(
				<Divider
					key={`divider:${nodeKey(stack.children[index - 1] ?? child, contentHosts)}|${nodeKey(child, contentHosts)}`}
					stack={stack}
					path={path}
					index={index - 1}
					sizePx={sizePx}
					stackRef={ref}
					corners={cornersOf(path, host)}
					isDropTarget={feedback.dividerIndex === index - 1}
					host={host}
				/>,
			);
		}
		items.push(
			<NodeView
				key={nodeKey(child, contentHosts)}
				node={child}
				path={[...path, index]}
				orderKey={childKeys.orderKey}
				aheadKey={childKeys.aheadKeys[index] ?? ""}
				parentDirection={stack.direction}
				host={host}
				isRootChild={isRoot}
			/>,
		);
	});

	return (
		<div
			ref={ref}
			data-tile-stack={stack.direction}
			// Upstream's bare tiles viewport (bcb2865eb1 shared-62 `{"data-tiles-viewport": ""}`, no mounted count or
			// line marker): the line-mode rules key on it, so local is always in line mode at the viewport.
			{...(isRoot
				?
					{
						"data-tiles-viewport": "",
					}
				: {})}
			{...(isRoot && host.movingTile !== null
				?
					{
						"data-tiles-moving": "",
					}
				: {})}
			className={`relative flex h-full min-h-0 min-w-0 items-stretch ${stack.direction === "row" ? "flex-row" : "flex-col"}${
				isRoot && host.dragging !== null ? " tiles-dragging" : ""
			}`}
			style={
				isRoot
					? VIEWPORT_STYLE
					: holdsExpanded(stack, host)
						? EXPANDED_FLEX_STYLE
						:
							{
								flex: `${stack.flex} 1 0`,
							}
			}
		>
			{items}
			{feedback.edge !== null && (
				<TileDropIndicator
					edge={feedback.edge}
					outset={dropIndicatorOutset(host.layout.root, path, feedback.edge)}
				/>
			)}
		</div>
	);
}

function NodeView({
	node,
	path,
	orderKey,
	aheadKey,
	host,
	isRootChild,
	parentDirection,
}: {
	node: LayoutNode;
	path: readonly number[];
	/** Upstream's slot keys: the tile's sibling ids at every level, and the ones ahead of it. */
	orderKey: string;
	aheadKey: string;
	host: InternalHost;
	isRootChild: boolean;
	parentDirection: Direction;
})
{
	const style = host.phone
		?
			{
				flex: `${node.flex} 1 0`,
			}
		: resolvedStyle(node, path, parentDirection, host.resolved);
	const phone = isRootChild && host.phone;
	const holdsChat = tileIdsOf(node).includes("chat");
	const phoneMin = host.stacked ? "min-w-0" : holdsChat ? PHONE_CHAT_MIN_CLASS : PHONE_PANE_MIN_CLASS;
	// On desktop the inline min-width (the resolved floor) replaces min-w-0; the inline min-height overrides min-h-0.
	const slotClass = `relative min-h-0 ${phone ? phoneMin : host.phone ? "min-w-0" : ""}`.trimEnd();
	// Upstream tile `Q` layers: the chat wrap at z-index 0 under its overflowing shell, panes at 1 above it.
	const layered = tileIdsOf(host.layout.root).length > 1;
	if (node.kind === "stack")
	{
		// Upstream ft's `P`: a stack whose every tile is hidden or dropped merges rt; no `inert`, its tiles carry their own.
		// The solo layout has no resolved sizes, so the hidden stack takes its stored weight.
		const hidden =
			host.expanded !== null &&
			isNodeHidden(node, host.hidden, (id) => id === host.expanded || host.hidden.has(id));
		return (
			<div
				className={`flex ${slotClass}`}
				style={
					hidden
						?
							{
								...style,
								flex: `${node.flex} 1 0`,
								...HIDDEN_TILE_STYLE,
							}
						: holdsExpanded(node, host)
							?
								{
									...style,
									...EXPANDED_FLEX_STYLE,
								}
							: style
				}
				{...(phone
					?
						{
							"data-pane-phone": "",
						}
					: {})}
			>
				<StackView stack={node} path={path} orderKey={orderKey} aheadKey={aheadKey} host={host} />
			</div>
		);
	}
	if (node.tileId === "chat")
	{
		const hidden = host.hidden.has("chat");
		// Upstream's line-mode tile shell (`Zy(8, !0)`): 8px at the bottom only, flush with the sidebar and the end edge
		// in every layout. Not on a phone until a live 390px read shows upstream insets there.
		const padded = !host.phone;
		// Upstream's `.tiles-shell[data-tile-overflow-anchor]`: pinned to the chat's outer edge at the full slot
		// width but never under 320px, so a narrower slot slides the shell under the neighbouring pane. Upstream has
		// no width or pointer condition on it, so a phone gets it too.
		const anchor = leftEdgeTiles(host.flowRoot).has("chat") ? "left" : "right";
		// Upstream `vFe`/ca67f2c9d: under a drawn overlay the chat carries the shift vars and its shell is clipped.
		const drawn = host.overlay?.drawn ?? null;
		const reserve =
			drawn === null
				? undefined
				:
					{
						"--tile-overlay-reserve": `${drawn.reservePx}px`,
					};
		return (
			<TileSlot
				tileId="chat"
				path={path}
				host={host}
				orderKey={orderKey}
				aheadKey={aheadKey}
				// Upstream's chat slot is the `tile-slot` container in every mode, so a phone-width slot still narrows the
				// session outline's --chat-gutter to 16px.
				className={`${slotClass} @container/tile-slot z-0`}
				style={
					padded
						?
							{
								...style,
								"--tiles-padding": "8px",
								"--tile-shell-ground": "var(--color-page)",
								...(drawn === null ? {} : overlayShiftVars(drawn.reservePx)),
							}
						: style
				}
				hidden={hidden}
				weight={node.flex}
				shellClassName={`absolute inset-y-0 w-full min-w-[320px] bg-[var(--tile-shell-ground)]${
					drawn === null ? "" : " tiles-under-overlay"
				}`}
				shellStyle={
				{
					[anchor]: 0,
					...(padded
						?
							{
								padding: CHAT_SHELL_PADDING,
							}
						: {}),
					"--tile-overflow-min": `${CHAT_OVERFLOW_MIN_PX}px`,
					...reserve,
				}}
				overflowAnchor={anchor}
				{...(drawn === null
					? {}
					:
						{
							"data-pane-overlay": "",
						})}
			/>
		);
	}
	const expanded = host.expanded === node.tileId;
	const hidden = host.hidden.has(node.tileId);
	// Upstream's solo layout drops every tile that is neither expanded nor kept (`q9`), so it unmounts.
	if (host.expanded !== null && !expanded && !hidden) return null;
	const definition = paneIn(node.tileId, host.groupFronts.get(node.tileId), host.definitions);
	if (definition === undefined) return null;
	const overlay = host.overlay?.tileId === node.tileId ? host.overlay : null;
	// Upstream shared-20 `it`'s `top`: while the header is lifted, a pane on the top edge starts below the wide row.
	// An expanded pane covers the row, so it keeps its full height.
	const paddingTop = expanded ? undefined : wideRowTopPadding(node.tileId, host.layout.root, host.under);
	const shellStyle: CSSProperties | undefined = overlay?.drawn
		?
			{
				"--tile-overlay-reserve": `${overlay.drawn.reservePx}px`,
				padding: 0,
				"--tiles-padding": "8px",
				"--tile-shell-ground": "var(--color-page)",
				...(paddingTop === undefined
					? {}
					:
						{
							paddingTop,
						}),
			}
		: paddingTop === undefined
			? undefined
			:
				{
					paddingTop,
				};
	return (
		<TileSlot
			tileId={node.tileId}
			path={path}
			host={host}
			orderKey={orderKey}
			aheadKey={aheadKey}
			shellClassName={overlay?.drawn ? "h-full tiles-overlay-shell" : "h-full"}
			shellStyle={shellStyle}
			className={expanded ? "relative min-h-0 min-w-0" : layered ? `${slotClass} z-[1]` : slotClass}
			style={expanded ? EXPANDED_FLEX_STYLE : overlay === null ? style : overlaySlotStyle(style, overlay.drawn)}
			hidden={hidden}
			weight={node.flex}
			phone={expanded ? host.phone : phone}
			{...(expanded
				?
					{
						"data-pane-expanded": true,
					}
				: {})}
		/>
	);
}

/** Whether the expanded tile sits somewhere inside this stack. */
function holdsExpanded(stack: LayoutNode, host: InternalHost): boolean
{
	return host.expanded !== null && tileIdsOf(stack).includes(host.expanded);
}

/**
 * Upstream ca67f2c9d `pt`: the overlaid pane's wrap leaves the flow, pinned to the row's end at its fitted width
 * above the chat. Until the fit is measured it stays out of the flow unseen, so the chat measures as if alone.
 */
function overlaySlotStyle(style: CSSProperties, drawn: DrawnOverlay | null): CSSProperties
{
	if (drawn === null)
	{
		return {
			...style,
			...HIDDEN_TILE_STYLE,
		};
	}
	return {
		...style,
		position: "absolute",
		top: 0,
		bottom: 0,
		insetInlineEnd: OVERLAY_SPLIT.padding,
		width: drawn.width,
		zIndex: 2,
	};
}

/**
 * Upstream's tile wrap and stack styles from the render map: the resolved flex, the row floor clamped to the
 * allocation as min-width (0 for a stack inside a column) and a tile's min-height. Before the first measurement
 * the flex stays raw and min-width is the bare floor (upstream `Ve`), min-height upstream `Ae`'s 100px.
 */
function resolvedStyle(
	node: LayoutNode,
	path: readonly number[],
	parentDirection: Direction,
	resolved: ReadonlyMap<string, ResolvedNode> | null,
): CSSProperties
{
	const entry = resolved?.get(path.join("."));
	const isTile = node.kind === "tile";
	const bareFloor = isTile || parentDirection === "row" ? tileFloor(node, "row") : 0;
	const minHeight = entry === undefined ? UNMEASURED_MIN_HEIGHT_PX : entry.minHeightPx;
	return {
		// Six decimals, as the live upstream values were read; browsers serialise fewer digits anyway.
		flex: `${entry === undefined ? node.flex : Math.round(entry.flex * 1e6) / 1e6} 1 0px`,
		minWidth: `${entry?.minWidthPx ?? bareFloor}px`,
		...(isTile && minHeight !== null
			?
				{
					minHeight: `${minHeight}px`,
				}
			: {}),
	};
}

/**
 * Upstream `wt`: the tile wrap (layout classes, flex and floors, the hide) around its `.tiles-shell`, which adopts the
 * tile's persistent content host. The wrap and shell may remount when the layout re-parents the tile; the content,
 * portalled into the host, does not.
 */
function TileSlot({
	tileId,
	host,
	orderKey,
	aheadKey,
	className,
	style,
	hidden,
	weight,
	phone = false,
	shellClassName,
	shellStyle,
	overflowAnchor,
	path,
	...data
}: {
	tileId: TileId;
	host: InternalHost;
	/** The slot's sibling ids at every level; when they change, the host is snapshotted and restored around the move. */
	orderKey: string;
	/** The siblings ahead of the slot at every level. */
	aheadKey: string;
	className?: string;
	style?: CSSProperties | undefined;
	/** Kept mounted while another tile is expanded: `inert` plus upstream's `rt` hide, never `display: none`. */
	hidden?: boolean;
	/** The node's stored flex, which the solo layout (no resolved sizes) gives the wrap while hidden. */
	weight: number;
	phone?: boolean;
	shellClassName: string;
	shellStyle?: CSSProperties | undefined;
	overflowAnchor?: "left" | "right";
	/** The tile's path in the layout, which places a wrap drop indicator's outset. */
	path: readonly number[];
	"data-pane-expanded"?: boolean;
	"data-pane-overlay"?: "";
})
{
	const {contentHosts} = host;
	const edges = host.shellEdges.get(tileId);
	const lifted = host.movingTile === tileId;
	const wrapEdge = wrapDropEdge(tileId, host.dropTarget);
	const cellRef = useRef<HTMLDivElement | null>(null);
	// Upstream's box-over-pane: the composer floats over the expanded pane instead of hiding with the chat.
	const boxFloats = isPane(tileId) && host.expanded === tileId && host.hidden.has("chat");
	// Upstream's shell ref: adopt the host on mount; the cleanup snapshots and parks it if it is still here.
	const adopt = useCallback(
		(cell: HTMLDivElement | null) =>
		{
			cellRef.current = cell;
			if (cell === null) return undefined;
			const release = contentHosts.adopt(tileId, cell);
			return () =>
			{
				cellRef.current = null;
				release();
			};
		},
		[contentHosts, tileId],
	);
	// Upstream's orderKey effect: React moves a reordered shell with insertBefore, which resets scroll and focus.
	const nextAheadKey = useEffectEvent(() => aheadKey);
	useLayoutEffect(() =>
	{
		const cell = cellRef.current;
		if (cell === null) return undefined;
		contentHosts.slotMoved(tileId, cell);
		return () =>
		{
			contentHosts.slotWillMove(tileId, cell, siblingMovedAhead(orderKey, aheadKey, nextAheadKey()));
		};
	}, [contentHosts, tileId, orderKey, aheadKey]);
	return (
		<div
			data-tile-slot={tileId}
			className={className}
			// Upstream wt: the hide merges after the flex and floors, with the solo layout's stored flex and min-width 0.
			style={
				hidden
					?
						{
							...style,
							flex: `${weight} 1 0`,
							minWidth: 0,
							...HIDDEN_TILE_STYLE,
						}
					: lifted
						?
							{
								...style,
								...LIFTED_TILE_STYLE,
							}
						: style
			}
			inert={hidden}
			{...(phone
				?
					{
						"data-pane-phone": "",
					}
				: {})}
			{...(host.movingTile === tileId
				?
					{
						"data-tile-moving": "",
					}
				: {})}
			{...(boxFloats
				?
					{
						"data-box-floats": "",
					}
				: {})}
			{...data}
		>
			<div
				ref={adopt}
				className={`tiles-shell ${shellClassName}`}
				style={shellStyle}
				{...(overflowAnchor === undefined
					? {}
					:
						{
							"data-tile-overflow-anchor": overflowAnchor,
						})}
				{...(edges?.afterLineX === true
					?
						{
							"data-after-line-x": "",
						}
					: {})}
				{...(edges?.afterLineY === true
					?
						{
							"data-after-line-y": "",
						}
					: {})}
				{...(edges?.stripOverStart === true
					?
						{
							"data-strip-over-start": "",
						}
					: {})}
				{...(edges?.stripOverFoot === true
					?
						{
							"data-strip-over-foot": "",
						}
					: {})}
				{...(edges?.stripOverEnd === true
					?
						{
							"data-strip-over-end": "",
						}
					: {})}
			/>
			{wrapEdge !== null && (
				<TileDropIndicator edge={wrapEdge} outset={dropIndicatorOutset(host.layout.root, path, wrapEdge)} />
			)}
			{boxFloats && <FloatingBoxSlot dock={host.messageBox} tileKind={tileId} />}
		</div>
	);
}

/** Upstream's clip wrapper (c3afa59a6) and the slot the message box floats in, which follow the pane the tile shows. */
function FloatingBoxSlot({dock, tileKind}: {dock: MessageBoxDock; tileKind: PaneId})
{
	const kind = paneShownIn(useSidePanel().panel, tileKind);
	return (
		// The wrapper sits 0.75rem up over upstream's file pane, local Files.
		<div
			className="pointer-events-none absolute inset-0 z-10 overflow-clip"
			style={kind === "files" ? BOX_CLIP_OVER_FILES : undefined}
		>
			<div
				ref={measureBoxRoom}
				data-box-slot=""
				data-floats=""
				className="epitaxy-chat-panel @container/tile-slot flex max-h-3/5 min-h-0 flex-col justify-end empty:hidden print:hidden box-over-pane pointer-events-none absolute inset-x-0 bottom-0"
			>
				<MessageBoxOverlay dock={dock} kind={kind} />
			</div>
		</div>
	);
}

const BOX_CLIP_OVER_FILES =
{
	bottom: "0.75rem",
} as const;

/**
 * Upstream `w_`'s border-box observer on the floating slot: it gives the `data-box-floats` root
 * `--box-room`, the slot's height plus 12px and at least 5.75rem, which pane scrollers pad their foot by.
 */
function measureBoxRoom(slot: HTMLDivElement | null): (() => void) | undefined
{
	const root = slot?.closest<HTMLElement>("[data-box-floats]");
	if (slot === null || root === null || root === undefined || typeof ResizeObserver === "undefined") return undefined;
	const observer = new ResizeObserver(([entry]) =>
	{
		const size = entry?.borderBoxSize[0];
		if (size !== undefined)
			root.style.setProperty("--box-room", `calc(max(5.75rem, ${size.blockSize}px + 0.75rem) + 0px)`);
	});
	observer.observe(
		slot,
		{
			box: "border-box",
		},
	);
	return () =>
	{
		observer.disconnect();
		root.style.removeProperty("--box-room");
	};
}

/**
 * Upstream's dragged tile wrap: it follows the pointer (`--tile-drag-x/y`, written by the drag) lifted by dragLift.
 * Local tiles share no 3D context, so z-index orders it above the other tiles and dividers.
 */
const LIFTED_TILE_STYLE =
{
	transform: `translate3d(var(--tile-drag-x, 0px), var(--tile-drag-y, 0px), ${TILE_DRAG_LIFT_PX}px)`,
	zIndex: 30,
} as const satisfies CSSProperties;

const CONTENTS_STYLE =
{
	display: "contents",
} as const satisfies CSSProperties;

const WIDE_ROW_STYLE =
{
	zIndex: 2,
} as const satisfies CSSProperties;
/** Upstream cc43287c9: the titlebar leaves with the hidden chat, so it never paints over an expanded pane. */
const HIDDEN_WIDE_ROW_STYLE =
{
	...WIDE_ROW_STYLE,
	visibility: "hidden",
} as const satisfies CSSProperties;

function wideRowStyle(chatHidden: boolean, drawn: DrawnOverlay | null): CSSProperties
{
	const base = chatHidden ? HIDDEN_WIDE_ROW_STYLE : WIDE_ROW_STYLE;
	return drawn === null
		? base
		:
			{
				...base,
				"--epitaxy-overlay-titlebar-shift": `${-drawn.reservePx}px`,
			};
}

const BELOW_WIDE_ROW_STYLE =
{
	top: "var(--wide-title-row-h)",
} as const satisfies CSSProperties;

/** The chat tile's content: its Move grip (once a pane shares the row) above the transcript. */
function ChatTileContent({host, chat}: {host: InternalHost; chat: ReactNode})
{
	const tiles = tileIdsOf(host.flowRoot).length;
	const root = host.flowRoot;
	const besidePane = !host.phone && chatBesidePane(root);
	const attributes = useMemo<ChatPanelAttributes>(
		() =>
			besidePane
				?
					{
						"data-chat-beside-pane": "",
					}
				: {},
		[besidePane],
	);
	// Upstream `Fp` keeps the chat's drag handle in the chat, below the spacer the lifted header leaves.
	const belowRow = host.under !== null && host.wideRow?.overChat === true;
	return (
		<>
			{!host.hidden.has("chat") && !host.stacked && tiles > 1 && (
				// Keep the chat's Move grip above its titlebar while the transcript scrolls.
				<div className="sticky top-0 z-20 h-0" style={belowRow ? BELOW_WIDE_ROW_STYLE : undefined}>
					<MoveHandle tileId="chat" title="Chat" host={host} />
				</div>
			)}
			<WideTitleRowContext.Provider value={host.wideRow}>
				<ChatPanelContext.Provider value={attributes}>{chat}</ChatPanelContext.Provider>
			</WideTitleRowContext.Provider>
		</>
	);
}

const MESSAGE_BOX_ID = "message-box";

/**
 * Upstream's moving message box: the composer lives in its own host, docked in the chat tile or, while a pane is
 * expanded and the chat hidden, floated over that pane. It moves without remounting, so a focused composer keeps focus.
 */
class MessageBoxDock
{
	readonly hosts: TileContentHosts;
	private home: Element | null = null;
	private overlay: Element | null = null;
	private floating: FloatingBoxState | null = null;
	private view: FloatingBoxView =
	{
		phase: "rests",
		busy: false,
		newReply: false,
	};
	private onView: ((view: FloatingBoxView) => void) | null = null;

	constructor(doc: Document)
	{
		this.hosts = new TileContentHosts(doc);
	}

	readonly float = (onView: (view: FloatingBoxView) => void) =>
	{
		this.onView = onView;
		const floating = new FloatingBoxState(this.host(), (phase) =>
		{
			this.show(
				{
					...this.view,
					phase,
				},
			);
		});
		this.floating = floating;
		const column = this.host().querySelector<HTMLElement>("[data-box-column]");
		const stopMorph = column === null || typeof ResizeObserver === "undefined" ? undefined : morphBoxColumn(column);
		onView(this.view);
		return () =>
		{
			stopMorph?.();
			floating.dispose();
			this.floating = null;
			this.onView = null;
		};
	};

	readonly focusEditor = () =>
	{
		this.floating?.focusEditor();
	};

	readonly acknowledge = () =>
	{
		this.floating?.acknowledge();
	};

	setTurn(turn: Pick<FloatingBoxView, "busy" | "newReply">): void
	{
		this.show(
			{
				...this.view,
				...turn,
			},
		);
	}

	private show(view: FloatingBoxView): void
	{
		const {phase, busy, newReply} = this.view;
		if (view.phase === phase && view.busy === busy && view.newReply === newReply) return;
		this.view = view;
		this.onView?.(view);
	}

	/** Upstream's box handlers, on React's tree so that menus the composer portals to the body count as inside. */
	readonly insideHandlers =
	{
		onPointerDownCapture: (event: ReactPointerEvent) =>
		{
			this.floating?.pointerDown(event.nativeEvent);
		},
		onFocusCapture: (event: ReactFocusEvent) =>
		{
			this.floating?.focus(event.nativeEvent);
		},
		onClickCapture: (event: ReactMouseEvent) =>
		{
			this.floating?.click(event.nativeEvent);
		},
		onBlurCapture: (event: ReactFocusEvent) =>
		{
			this.floating?.blur(event.nativeEvent);
		},
	};

	host(): HTMLDivElement
	{
		return this.hosts.host(MESSAGE_BOX_ID);
	}

	readonly homeRef = (cell: HTMLDivElement | null) =>
	{
		this.home = cell;
		this.place();
		return () =>
		{
			this.home = null;
		};
	};

	/** The cleanup runs before React removes the overlay, so the host moves home while still connected. */
	readonly overlayRef = (cell: HTMLDivElement | null) =>
	{
		this.overlay = cell;
		this.place();
		return () =>
		{
			this.overlay = null;
			this.place();
		};
	};

	private place(): void
	{
		const cell = this.overlay ?? this.home;
		if (cell !== null) this.hosts.moveTo(MESSAGE_BOX_ID, cell);
	}
}

interface MessageBoxHost
{
	dock: MessageBoxDock;
	/** Null on Home, and until the session's saved layout tells whether its chat is hidden. */
	sessionId: string | null;
	/** An expanded pane covers the chat, so a reply that lands goes unseen. */
	chatHidden: boolean;
	/** The pane the box floats over, or null while the chat shows. */
	floatsOver: PaneId | null;
}

const MessageBoxContext = createContext<MessageBoxHost | null>(null);

/**
 * Upstream `At`'s "New reply" note: whether a finished turn left a reply other than the one that was last when the
 * chat went out of sight. Showing the chat forgets that session's reply; visiting another session does not.
 */
function useNewReply(host: MessageBoxHost | null, busy: boolean, reply: string | undefined): boolean
{
	const [lastSeen, setLastSeen] = useState<ReadonlyMap<string, string | undefined>>(new Map());
	const sessionId = host?.sessionId ?? null;
	if (host === null || sessionId === null) return false;
	const seen = lastSeen.has(sessionId);
	if (!host.chatHidden)
	{
		if (seen) setLastSeen(new Map([...lastSeen].filter(([id]) => id !== sessionId)));
		return false;
	}
	if (!seen)
	{
		// An idle session with no reply is still loading its transcript.
		if (busy || reply !== undefined) setLastSeen(new Map([...lastSeen, [sessionId, reply]]));
		return false;
	}
	return !busy && reply !== undefined && reply !== lastSeen.get(sessionId);
}

/** Upstream `data-moving-message-box`: wraps the composer so it floats over an expanded pane; inline outside a host. */
export function MovingMessageBox({
	busy = false,
	reply,
	children,
}: {
	busy?: boolean;
	/** The id of the session's last reply. */
	reply?: string | undefined;
	children: ReactNode;
}): ReactNode
{
	const host = useContext(MessageBoxContext);
	const dock = host?.dock ?? null;
	const newReply = useNewReply(host, busy, reply);
	const file = useBoxFile(host?.floatsOver ?? null);
	useLayoutEffect(() =>
	{
		dock?.setTurn(
			{
				busy,
				newReply,
			},
		);
	}, [dock, busy, newReply]);
	if (dock === null) return children;
	return (
		<>
			<div ref={dock.homeRef} style={CONTENTS_STYLE} data-moving-message-box="" />
			{createPortal(
				<div style={CONTENTS_STYLE} {...dock.insideHandlers}>
					<BoxFileLabelContext value={file === null ? undefined : boxFileLabel(file)}>
						{children}
					</BoxFileLabelContext>
				</div>,
				dock.host(),
			)}
		</>
	);
}

/** What a pane tile draws: its own pane, or for a side panel group the panel, named after the tab in `front`. */
function paneIn(tile: PaneId, front: PaneId | undefined, definitions: PaneDefinitions): PaneDefinition | undefined
{
	const panel = definitions.get("launcher");
	if (front === undefined || panel === undefined) return definitions.get(tile);
	return {
		...panel,
		title: definitions.get(front)?.title ?? panel.title,
	};
}

/**
 * Upstream `Tt`: a tile's content, portalled into its persistent host in a display:contents wrapper. Focus and presses
 * inside the host reach the focused-tile state through the registry's host listeners.
 */
function TileContent({
	tileId,
	parked,
	host,
	chat,
}: {
	tileId: TileId;
	/** The tile is out of the layout, in a panel the toggle hid, so nothing in it can take focus. */
	parked: boolean;
	host: InternalHost;
	chat: ReactNode;
})
{
	const front = host.groupFronts.get(tileId);
	const definition = isPane(tileId) ? paneIn(tileId, front, host.definitions) : undefined;
	if (isPane(tileId) && definition === undefined) return null;
	return createPortal(
		<div style={CONTENTS_STYLE} inert={parked}>
			{isPane(tileId) && definition !== undefined ? (
				<TileRowEndContext value={host.expanded !== tileId && host.rowEnd.has(tileId)}>
					<TileHiddenContext value={parked || host.hidden.has(tileId)}>
						<SidePanelTileContext value={front === undefined ? "launcher" : tileId}>
							<PaneSurface
								kind={tileId}
								surface={front === undefined ? tileId : "launcher"}
								definition={definition}
								host={host}
							/>
						</SidePanelTileContext>
					</TileHiddenContext>
				</TileRowEndContext>
			) : (
				<ChatTileContent host={host} chat={chat} />
			)}
		</div>,
		host.contentHosts.host(tileId),
	);
}

/**
 * Upstream `Ct`: before a structural change commits, freeze every host's scrolls and box (a detached cell reads 0);
 * thaw once the new tree is in place.
 */
class ScrollFreezer extends Component<
{
	contentHosts: TileContentHosts;
	structureKey: string;
	liveTileIds: ReadonlySet<TileId>;
}>
{
	override getSnapshotBeforeUpdate(
		previous: Readonly<
		{
			structureKey: string;
		}>,
	): null
	{
		if (previous.structureKey !== this.props.structureKey)
			this.props.contentHosts.freezeScrolls(this.props.liveTileIds);
		return null;
	}

	override componentDidMount(): void
	{
		this.props.contentHosts.thawScrolls();
	}

	override componentDidUpdate(): void
	{
		this.props.contentHosts.thawScrolls();
	}

	override render(): null
	{
		return null;
	}
}

/**
 * Session tiling pane host modelled on claude.ai/code: the chat tile plus the
 * registered side panes laid out by the pure reducers in `lib/pane-layout`.
 * ⌘\ closes one pane, even from the chat; ⇧⌘\ expands or collapses one, falling back to
 * `onExpandWithoutPane` when no pane is open. `requestedPane` (the `?pane=`
 * deep link) opens as `openPane` does once the saved layout loads, if that kind is registered.
 */
export function TileHost({
	sessionId,
	onExpandWithoutPane,
	requestedPane,
	onRequestedPaneHandled,
	wideTitleRow = WIDE_TITLE_ROW,
	needsInput = false,
	children,
}: {
	/** Null for the new-session home, which upstream's bare /code also renders as the lone chat tile. */
	sessionId: string | null;
	onExpandWithoutPane?: () => void;
	requestedPane?: PaneId | undefined;
	onRequestedPaneHandled?: (() => void) | undefined;
	/** The wide title row variant (upstream `__gb__2285377532`); defaults to the local switch. */
	wideTitleRow?: WideTitleRowVariant | null;
	/** A card in the chat waits for an answer, so a phone showing a pane offers the way back to it. */
	needsInput?: boolean;
	children: ReactNode;
})
{
	const definitions = usePaneDefinitions();
	// Upstream bcb2865eb1's side panel group: the `launcher` tile's tabs, kept per session while the toggle hides it
	// and stored beside the session's tile layout, so a reload brings the panel back with its tabs.
	const [sideState, setSideState] = useState<
	{
		sessionId: string | null;
		tabs: SidePanelTabs | null;
		/** The panel has been shown since the session opened, so hiding it leaves panes to keep mounted. */
		mounted: boolean;
	}>(
		{
			sessionId: null,
			tabs: null,
			mounted: false,
		},
	);
	useEffect(() =>
	{
		setSideState(
			{
				sessionId,
				tabs: sessionId === null ? null : loadSidePanelTabs(sessionId),
				mounted: false,
			},
		);
	}, [sessionId]);
	const storedSide = sideState.sessionId === sessionId ? sideState.tabs : null;
	const {savedLayout, saveUpdate, renameSaved, loaded} = usePersistedLayout(
		sessionId,
		definitions,
		storedSide?.groups ?? NO_GROUPS,
	);
	const phone = usePhoneSheet();
	const narrow = usePhoneScreens();
	// A 600-640px phone shows saved desktop columns stacked in one side column, and edits made there keep the saved
	// columns. Narrower, the saved layout itself is drawn as screens, one per column.
	const merged = phone && !narrow;
	const layout = useMemo(() => (merged ? fitPhoneLayout(savedLayout) : savedLayout), [merged, savedLayout]);
	const {root: drawnRoot, screens} = useMemo<PhoneScreens>(
		() =>
			narrow
				? phoneScreens(layout)
				:
					{
						root: layout.root,
						screens: 1,
					},
		[narrow, layout],
	);
	const stacked = screens > 1;
	const [askedFor, setAskedFor] = useState<AskedForTile | null>(null);
	const askFor = useCallback((tileId: PaneId) =>
	{
		setAskedFor(
			{
				tileId,
			},
		);
	}, []);
	const {scrollerRef, chatIs, showChat, onFocus, onScroll} = useTileScreens(screens, sessionId, askedFor);
	const showJump = stacked && needsInput && chatIs !== null;
	const jumpRef = useRef<HTMLDivElement>(null);
	// The jump button takes focus along when it goes: to the chat's cell, which opens no keyboard.
	useLayoutEffect(() =>
	{
		if (showJump || jumpRef.current?.contains(document.activeElement) !== true) return;
		const cell = scrollerRef.current?.querySelector<HTMLElement>('[data-tile-slot="chat"] > .tiles-shell');
		if (cell === null || cell === undefined) return;
		if (!cell.hasAttribute("tabindex")) cell.tabIndex = -1;
		cell.focus(
			{
				preventScroll: true,
			},
		);
	}, [showJump, scrollerRef]);
	const update = useCallback(
		(fn: LayoutUpdate) =>
		{
			saveUpdate(merged ? (state) => updatePhoneView(state, fn) : fn);
		},
		[merged, saveUpdate],
	);
	const rootRef = useRef<HTMLDivElement>(null);
	const rootSize = useElementSize(rootRef);
	const resolved = useMemo(
		() => (rootSize.width > 0 && !phone ? resolveTileLayout(layout.root, rootSize) : null),
		[rootSize, phone, layout.root],
	);
	// Upstream fits only user-initiated opens; a phone skips it, since its edits keep the saved desktop columns.
	const fitWidth = useCallback(
		(): number | undefined => (phone ? undefined : rootRef.current?.getBoundingClientRect().width),
		[phone],
	);
	const collapsedRef = useRef<PaneId | null>(null);
	const collapse = useCallback(() =>
	{
		collapsedRef.current = layout.expanded;
		update(collapsePane);
	}, [layout.expanded, update]);

	/**
	 * Upstream's `closeSidePane` and `setSidePane` both drop the pane's `paneViewStacks` entry: closing a pane, or opening
	 * it without naming a view, returns it to its own content. Hiding the side panel, switching tabs and moving the pane
	 * keep the view.
	 */
	const dropPushedViews = useCallback(
		(kinds: readonly PaneId[]) =>
		{
			if (sessionId !== null && kinds.includes("background-tasks")) popTaskAgent(sessionId);
		},
		[sessionId],
	);

	const openKinds = useMemo(() => tileIdsOf(layout.root).filter(isPane), [layout.root]);

	const sideShown = openKinds.includes("launcher");
	// A panel closed other than by the toggle (its Close button, its last tab) loses its tabs.
	const side = useMemo(() =>
	{
		const kept =
			storedSide === null
				? null
				: registeredTabs(
						storedSide,
						(kind) => definitions.has(kind),
						(tile) => !sideShown || openKinds.includes(tile),
					);
		if (sideShown) return kept ?? emptySidePanel();
		return kept?.hidden === true ? kept : null;
	}, [sideShown, storedSide, definitions, openKinds]);
	const setSide = useCallback(
		(tabs: SidePanelTabs | null) =>
		{
			setSideState((previous) => (
			{
				sessionId,
				tabs,
				mounted: sideShown || (previous.sessionId === sessionId && previous.mounted),
			}));
			if (sessionId !== null) saveSidePanelTabs(sessionId, tabs);
		},
		[sessionId, sideShown],
	);
	const sideTabOpen = useCallback(
		(kind: PaneId) => side !== null && kind !== "launcher" && holdsTab(side, kind),
		[side],
	);
	/** The side panel's tabs of one kind: several for Changes, one per repository. */
	const sideTabsOf = useCallback(
		(kind: PaneKind): PaneId[] =>
			side === null || kind === "launcher"
				? []
				: [side, ...side.groups].flatMap(({tabs}) => tabs.filter((tab) => paneKindOf(tab) === kind)),
		[side],
	);
	// Upstream's hidden panel only stops showing: its panes stay mounted, with their open files and unsaved edits. Their
	// tiles are out of the layout, so the shells park the hosts; a pane opened meanwhile as a tile of its own wins.
	const parkedSide = !sideShown && sideState.mounted ? side : null;
	const parkedTiles = useMemo(
		() =>
			parkedSide === null
				? []
				: ["launcher" as const, ...parkedSide.groups.map(({tile}) => tile)].filter(
						(tile) => !openKinds.includes(tile),
					),
		[parkedSide, openKinds],
	);
	const groupFronts = useMemo(
		() =>
			new Map(
				side?.groups
					.filter(({tile}) => sideShown || parkedTiles.includes(tile))
					.map(({tile, front}) => [tile, front]),
			),
		[side, sideShown, parkedTiles],
	);

	const [contentHosts] = useState(() => new TileContentHosts(document));
	const [messageBox] = useState(() => new MessageBoxDock(document));
	const [paneFiles] = useState(() => createPaneFiles());
	const [closeGuards] = useState(() => createPaneCloseGuards());
	/** The current closes, for one held by a guard: the layout can change before the person answers. */
	const closesRef = useRef<Closes | null>(null);
	const hidden = useMemo(() => hiddenWhileExpanded(layout.root, layout.expanded), [layout.root, layout.expanded]);
	const chatHidden = hidden.has("chat");
	const floatsOver =
		chatHidden && layout.expanded !== null ? paneShownIn(sideShown ? side : null, layout.expanded) : null;
	// Upstream cd96f2f13's reader: every pane on screen. An expanded pane covers the rest, and the box floats over it.
	const shownPanes = (): readonly ShownPane[] =>
	{
		const shown =
			floatsOver === null ? openKinds.map((tile) => paneShownIn(sideShown ? side : null, tile)) : [floatsOver];
		return shown.map((id) =>
		{
			const pane: ShownPane =
			{
				kind: paneKindOf(id),
			};
			const title = definitions.get(id)?.title;
			if (title !== undefined) pane.title = title;
			const path = isFilePane(id) ? paneFiles.get(id) : null;
			if (path !== null) pane.path = path;
			if (isDiffTile(id) && sessionId !== null) pane.diffScope = loadChangesScope(sessionId, id);
			if (id === floatsOver) pane.fullScreen = true;
			return pane;
		});
	};
	const shownPanesRef = useRef(shownPanes);
	useLayoutEffect(() =>
	{
		shownPanesRef.current = shownPanes;
	});
	// Stable, so that a pane or layout change does not re-render the composer, which reads the panes only at Send.
	const readShownPanes = useCallback(() => shownPanesRef.current(), []);
	const messageBoxHost = useMemo<MessageBoxHost>(
		() => (
		{
			dock: messageBox,
			sessionId: loaded ? sessionId : null,
			chatHidden,
			floatsOver,
		}),
		[messageBox, loaded, sessionId, chatHidden, floatsOver],
	);
	// Upstream's solo layout keeps only the expanded tile and the kept (`q9`) tiles mounted.
	const mountedTiles = useMemo(
		() =>
			tileIdsOf(layout.root).filter(
				(tileId) => layout.expanded === null || tileId === layout.expanded || hidden.has(tileId),
			),
		[layout.root, layout.expanded, hidden],
	);
	const liveTileIds = useMemo(() => new Set(mountedTiles), [mountedTiles]);

	// Upstream `VPe`: an unprompted open beside the lone chat is drawn over the chat's empty end while there is room,
	// and settles into the split on the next press, key, wheel or resize. A phone has no side panes to overlay.
	const overlaid = phone ? null : overlayTile(layout);
	const overlayOpenedAt = overlaid === null ? null : (layout.overlay?.openedAt ?? null);
	const [measured, setMeasured] = useState<DrawnOverlay | null>(null);
	const drawn = measured?.tileId === overlaid && measured.openedAt === overlayOpenedAt ? measured : null;
	const pendingOverlay = drawn === null ? overlaid : null;
	const settle = useCallback(() =>
	{
		update(settleOverlay);
	}, [update]);
	useLayoutEffect(() =>
	{
		if (pendingOverlay === null || overlayOpenedAt === null) return;
		const root = rootRef.current;
		const column = root?.querySelector("[data-epitaxy-chat-column]") ?? null;
		if (root === null || column === null)
		{
			settle();
			return;
		}
		const containerWidth = root.getBoundingClientRect().width;
		const fit = overlayFit(
			{
				root: layout.root,
				tileId: pendingOverlay,
				containerWidth,
				spareWidth: overlaySpareWidth(
					{
						containerWidth,
						chatColumnWidth: column.getBoundingClientRect().width + railOverhang(root),
						scrollbarWidth: scrollbarWidth(root),
					},
				),
			},
		);
		if (fit === null)
		{
			settle();
			return;
		}
		update((state) => syncOverlayPaneFlex(state, pendingOverlay, fit.paneFlex));
		setMeasured(
			{
				tileId: pendingOverlay,
				openedAt: overlayOpenedAt,
				width: fit.width,
				reservePx: fit.reservePx,
				containerWidth,
			},
		);
	}, [pendingOverlay, overlayOpenedAt, layout.root, settle, update]);
	const drawnKey = drawn === null ? null : `${drawn.tileId}\0${drawn.openedAt}`;
	const drawnWidth = drawn?.containerWidth ?? null;
	useEffect(() =>
	{
		const root = rootRef.current;
		if (drawnKey === null || drawnWidth === null || root === null) return undefined;
		const doc = root.ownerDocument;
		const passive =
		{
			capture: true,
			passive: true,
		};
		doc.addEventListener("pointerdown", settle, true);
		doc.addEventListener("keydown", settle, true);
		doc.addEventListener("wheel", settle, passive);
		const observer =
			typeof ResizeObserver === "undefined"
				? null
				: new ResizeObserver(() =>
					{
						if (Math.abs(root.getBoundingClientRect().width - drawnWidth) >= 1) settle();
					});
		observer?.observe(root);
		return () =>
		{
			doc.removeEventListener("pointerdown", settle, true);
			doc.removeEventListener("keydown", settle, true);
			doc.removeEventListener("wheel", settle, passive);
			observer?.disconnect();
		};
	}, [drawnKey, drawnWidth, settle]);
	const overlay = useMemo<HostOverlay | null>(
		() =>
			overlaid === null
				? null
				:
					{
						tileId: overlaid,
						drawn,
					},
		[overlaid, drawn],
	);
	const flowRoot = useMemo<StackNode>(
		() =>
			overlaid === null
				? drawnRoot
				:
					{
						...drawnRoot,
						children: drawnRoot.children.filter(
							(child) => child.kind !== "tile" || child.tileId !== overlaid,
						),
					},
		[drawnRoot, overlaid],
	);

	// Upstream recomputes the edges against out-of-flow neighbours, so an expanded tile leaves every shell without them.
	const shellEdges = useMemo(
		() =>
			layout.expanded === null && tileIdsOf(flowRoot).length > 1
				? tileShellEdges(flowRoot)
				: new Map<TileId, TileShellEdges>(),
		[flowRoot, layout.expanded],
	);
	const rowEnd = useMemo(() => rowEndOnlyTileIds(layout.root), [layout.root]);
	// Upstream `tFe`: `Pe = wd(eligible)`, the row element, and the lift the header reports. The phone sheet stands in
	// for upstream's ineligible layouts (tabbed side panel, pop-out).
	const wideVariant = phone ? null : wideTitleRow;
	const [rowEl, setRowEl] = useState<HTMLDivElement | null>(null);
	const [rowLifted, setRowLifted] = useState(false);
	const under = rowLifted ? wideVariant : null;
	const overChat = wideVariant !== null && topEdgeTiles(layout.root).has("chat");
	const wideRow = useMemo<WideTitleRowSlot | null>(
		() =>
			wideVariant === null
				? null
				:
					{
						el: rowEl,
						overChat,
						onRowLifted: setRowLifted,
					},
		[wideVariant, rowEl, overChat],
	);
	// Upstream `setInteractHandler(onTileInteract)`: focus entering a tile, or a press in it, makes it the focused tile.
	useLayoutEffect(() =>
	{
		contentHosts.setInteractHandler((id) =>
		{
			const tileId = parseTileId(id);
			if (tileId !== null) update((state) => focusPane(state, tileId));
		});
	}, [contentHosts, update]);
	const focusScopeRef = useRef(
		{
			sessionId,
			root: layout.root,
			side,
		},
	);
	// Upstream's retain effect: when the tile holding focus closes and focus fell to the body, hand focus to the nearest
	// neighbour with a focus target (usually the composer) and make the nearest neighbour the focused tile.
	useLayoutEffect(() =>
	{
		const previous = focusScopeRef.current;
		focusScopeRef.current =
		{
			sessionId,
			root: layout.root,
			side,
		};
		const closed = parseTileId(contentHosts.retain(liveTileIds, new Set(parkedTiles)));
		if (closed === null || previous.sessionId !== sessionId) return;
		// Its name went to the group that took its place, which takes focus over too.
		if (liveTileIds.has(closed) && contentHosts.focusTile(closed)) return;
		const before = new Set(tileIdsOf(previous.root));
		const after = new Set(tileIdsOf(layout.root));
		// Still in the layout while a pane is expanded: hidden or unmounted, not closed (the hide effect owns it).
		if (!before.has(closed) || (layout.expanded !== null && after.has(closed))) return;
		const heir = focusHeirOf(previous.side, side, closed);
		if (heir !== null && liveTileIds.has(heir) && !hidden.has(heir) && contentHosts.focusTile(heir)) return;
		// A tile opened in the same update owns focus.
		if ([...after].some((id) => !before.has(id))) return;
		const eligible = (id: TileId) => liveTileIds.has(id) && !hidden.has(id);
		const nearest = focusNeighbour(previous.root, closed, eligible) ?? mountedTiles.find(eligible) ?? null;
		const target =
			focusNeighbour(previous.root, closed, (id) => eligible(id) && contentHosts.hasFocusTarget(id)) ?? nearest;
		if (target === null || !eligible(target) || !contentHosts.focusTile(target)) return;
		if (nearest !== null && nearest !== target) update((state) => focusPane(state, nearest));
	}, [
		contentHosts,
		liveTileIds,
		sessionId,
		layout.root,
		layout.expanded,
		hidden,
		mountedTiles,
		update,
		side,
		parkedTiles,
	]);
	// A group whose tile is named after a pane the session stops offering takes another tab's name before that pane can
	// come back as a tile of its own. After the retain effect, which knows the hosts by the names just rendered.
	useLayoutEffect(() =>
	{
		if (side === null || storedSide === null) return;
		const steps = staleGroupNames(side, (kind) => definitions.has(kind), openKinds);
		if (steps.length === 0) return;
		for (const {from, to} of steps)
		{
			contentHosts.rename(from, to);
			renameSaved(from, to);
		}
		setSide(steps.reduce((panel, {from, to}) => renameGroup(panel, from, to), storedSide));
	}, [side, storedSide, definitions, openKinds, contentHosts, renameSaved, setSide]);
	const hiddenRef = useRef(hidden);
	const focusReturnRef = useRef<FocusReturn | null>(null);
	/** The tile focus sat in when ⇧⌘\ expanded a pane; read once by the hide effect. */
	const expandFromRef = useRef<TileId | null>(null);
	// Upstream's hide effect: a tile hidden while it held focus hands it to the first visible tile, and showing it again
	// takes focus back, unless focus moved off where it landed.
	useLayoutEffect(() =>
	{
		const previous = hiddenRef.current;
		hiddenRef.current = hidden;
		const pending = focusReturnRef.current;
		const expandFrom = expandFromRef.current;
		expandFromRef.current = null;
		if (pending !== null && !hidden.has(pending.from))
		{
			focusReturnRef.current = null;
			if (document.activeElement === pending.landedOn) contentHosts.focusTile(pending.from);
			return;
		}
		let from: TileId | null = null;
		for (const id of hidden) if (!previous.has(id) && (contentHosts.holdsFocus(id) || id === expandFrom)) from = id;
		if (from === null) return;
		const target = mountedTiles.find((id) => !hidden.has(id));
		if (target !== undefined && contentHosts.focusTile(target))
			focusReturnRef.current =
			{
				from,
				landedOn: document.activeElement,
			};
	}, [contentHosts, mountedTiles, hidden]);
	// Upstream `At`/`kt`: a press, or a key that is input (no Ctrl/Meta/Alt, not a lone modifier), cancels the return.
	useEffect(() =>
	{
		const cancel = () =>
		{
			focusReturnRef.current = null;
		};
		const onKeyDown = (event: KeyboardEvent) =>
		{
			if (isUserInputKey(event)) cancel();
		};
		document.addEventListener("pointerdown", cancel, true);
		document.addEventListener("keydown", onKeyDown, true);
		return () =>
		{
			document.removeEventListener("pointerdown", cancel, true);
			document.removeEventListener("keydown", onKeyDown, true);
		};
	}, []);
	// Passive, so it runs after the unmounting shells parked their hosts and the portals emptied them.
	useEffect(
		() => () =>
		{
			contentHosts.releaseParked();
		},
		[contentHosts],
	);

	const [keyboardPreview, setKeyboardPreview] = useState<KeyboardPreview | null>(null);
	const [lastKeyboardMove, setLastKeyboardMove] = useState<KeyboardMoveNotice | null>(null);
	const announceMove = useCallback((position: number, total: number) =>
	{
		setLastKeyboardMove((previous) => (
		{
			position,
			total,
			seq: (previous?.seq ?? 0) + 1,
		}));
	}, []);
	const [stackElements] = useState(() => new Map<string, HTMLElement>());
	/** Takes `tabs` out of the side panel's tiles; the panes left in a tile that takes another name stay mounted. */
	const removeTabTiles = useCallback(
		(panel: SidePanelTabs, tabs: readonly PaneId[], then: LayoutUpdate = (state) => state) =>
		{
			for (const {from, to} of tileStepsWithout(panel, tabs)) if (to !== null) contentHosts.rename(from, to);
			update((state) => then(tilesWithout(panel, tabs)(state)));
		},
		[contentHosts, update],
	);
	/** Asks the guards of the panes about to close. False when one holds the close, which then runs `proceed` itself. */
	const beginClose = useCallback(
		(kinds: readonly PaneId[], proceed: () => void): boolean =>
		{
			if (closeGuards.hold(kinds, proceed)) return false;
			dropPushedViews(kinds);
			return true;
		},
		[closeGuards, dropPushedViews],
	);
	/** Closes tabs of the side panel, and the tiles that go with the last tab of a strip. */
	const closeSideTabs = useCallback(
		(tabs: readonly PaneId[], front: PaneId, strip?: readonly string[]) =>
		{
			if (side === null) return;
			dropPushedViews(tabs);
			setSide(closeTabs(strip === undefined ? side : orderStrip(side, strip), tabs, front));
			removeTabTiles(side, tabs);
		},
		[side, setSide, removeTabTiles, dropPushedViews],
	);
	/** Closes a tile, unless one of its panes holds it: one of several side panel groups goes with its own tabs only. */
	const closeTile = useCallback(
		(tile: PaneId) =>
		{
			const strip =
				sideShown && side !== null && (tile === "launcher" || groupFronts.has(tile))
					? stripIn(side, tile)
					: null;
			if (!beginClose(strip?.tabs ?? [tile], () => closesRef.current?.closeTile(tile))) return;
			if (strip !== null && strip.groups.length > 0) closeSideTabs(strip.tabs, strip.active);
			else update((state) => closePane(state, tile));
		},
		[side, sideShown, groupFronts, beginClose, closeSideTabs, update],
	);
	/** Takes `tab` out of its strip into a tile of its own, which `place` puts in the layout. */
	const tearTab = useCallback(
		(panel: SidePanelTabs, tab: PaneId, place: LayoutUpdate) =>
		{
			setSide(tileTab(panel, tab));
			removeTabTiles(panel, [tab], place);
		},
		[setSide, removeTabTiles],
	);
	/** Gives `tab` a tile of its own at `target`, unless its pane holds the move, which remounts it. */
	const placeTab = useCallback(
		(tab: PaneId, target: TileDropTarget) =>
		{
			if (side === null || closeGuards.hold([tab], () => closesRef.current?.placeTab(tab, target))) return;
			tearTab(side, tab, (state) => applyTileDrop(state, tab, target));
		},
		[side, closeGuards, tearTab],
	);
	/** Makes `tabs` tabs of the strip a drag was dropped on, in the place it was dropped, unless a pane holds the move. */
	const joinStrip = useCallback(
		(tabs: readonly PaneId[], front: PaneId, drop: StripDrop) =>
		{
			const {at, before, ids} = drop;
			if (side === null) return;
			const into = at === "" ? undefined : PaneIdSchema.parse(at);
			// The strip can go while a guard holds the move.
			if (into !== undefined && !holdsTab(side, into)) return;
			if (closeGuards.hold(tabs, () => closesRef.current?.joinStrip(tabs, front, drop))) return;
			const joined = tabs.reduce((panel, tab) => untileTab(panel, tab, into), side);
			const strip = ids.toSpliced(before === null ? ids.length : ids.indexOf(before), 0, ...tabs);
			setSide(selectTab(orderStrip(joined, strip), front));
			const outside = tabs.filter((tab) => !holdsTab(side, tab));
			const inside = tabs.filter((tab) => holdsTab(side, tab));
			removeTabTiles(side, inside, (left) =>
				focusPane(
					outside.reduce(
						(next, tab) =>
							closePane(
								next,
								tab,
								{
									unprompted: true,
								},
							),
						left,
					),
					tileOfTab(joined, front),
				),
			);
		},
		[side, closeGuards, setSide, removeTabTiles],
	);
	const [movedTab, setMovedTab] = useState<MovedTab | null>(null);
	const moveTab = useCallback<SidePanelApi["moveTab"]>(
		(tab, move, options) =>
		{
			// The tab can go, or lose the move, while a guard holds it.
			if (side === null || !holdsTab(side, tab) || !tabMoves(side, layout, tab).includes(move)) return;
			const tile = tileOfTab(side, tab);
			const alone = stripIn(side, tile).tabs.length === 1;
			// A tab alone in its strip takes its tile along, which keeps its pane mounted.
			const remounts = move === "panel" ? tile !== "launcher" : !alone;
			if (remounts && closeGuards.hold([tab], () => closesRef.current?.moveTab(tab, move, options))) return;
			// The pane stores its pages as it renders, which it no longer does once it is on its way out.
			flushSync(options.prepare);
			setMovedTab(
				{
					tab,
					arrangement: arrangementOf(layout.root, side, tab),
				},
			);
			if (move !== "panel")
			{
				if (alone) update(moveTileTo(tile, move));
				else tearTab(side, tab, moveTileTo(tab, move));
				return;
			}
			if (tile === "launcher")
			{
				const widthPx = fitWidth();
				update((state) =>
					reopenAtDefault(
						state,
						"launcher",
						loadLastPaneFlex(),
						widthPx === undefined
							? undefined
							:
								{
									widthPx,
								},
					),
				);
				return;
			}
			update(uncoverTiles);
			joinStrip(
				[tab],
				tab,
				{
					at: "",
					before: null,
					ids: [...options.mainStrip],
				},
			);
		},
		[side, layout, closeGuards, update, tearTab, fitWidth, joinStrip],
	);
	const announceMovedTab = useEffectEvent((moved: MovedTab) =>
	{
		if (side !== null && arrangementOf(layout.root, side, moved.tab) !== moved.arrangement)
			announce("Moved tab", "side-panel-tab");
	});
	/** Focus goes to the moved tab from its own strip or from nowhere, and stays anywhere else. */
	const focusMovedTab = useEffectEvent(({tab}: MovedTab) =>
	{
		if (side === null || !holdsTab(side, tab)) return;
		const at = groupOf(side, tab)?.front ?? "";
		const strip = rootRef.current?.querySelector(`[data-side-panel-strip="${CSS.escape(at)}"]`);
		const {activeElement, body} = document;
		const elsewhere = activeElement !== null && activeElement !== body && strip?.contains(activeElement) !== true;
		if (elsewhere) return;
		strip?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus(
			{
				preventScroll: true,
			},
		);
	});
	// The menu of a tab that changes strips goes with its old one and never reports closing, so the host waits for it to
	// leave the page: an open menu hides the announcer and holds focus.
	useEffect(() =>
	{
		if (movedTab === null) return undefined;
		let frame = 0;
		const finish = (): boolean =>
		{
			if (document.querySelector("[data-vtb-menu]") !== null) return false;
			announceMovedTab(movedTab);
			frame = requestAnimationFrame(() =>
			{
				focusMovedTab(movedTab);
			});
			return true;
		};
		const observer = new MutationObserver(() =>
		{
			if (finish()) observer.disconnect();
		});
		if (!finish())
			observer.observe(
				document.body,
				{
					childList: true,
					subtree: true,
				},
			);
		return () =>
		{
			observer.disconnect();
			cancelAnimationFrame(frame);
		};
	}, [movedTab]);
	const drag = useTileDrag(rootRef, stackElements, layout, update, (tile, drop) =>
	{
		const inPanel = side !== null && (tile === "launcher" || groupFronts.has(tile));
		if (!inPanel) joinStrip([tile], tile, drop);
		else if (tile !== "launcher" || side.tabs.length > 0)
		{
			const {tabs, active} = stripIn(side, tile);
			joinStrip(tabs, active, drop);
		}
	});
	const
	{
		target: tabTarget,
		move: moveTornTab,
		end: endTearOut,
	} = useTabTearOut(
		rootRef,
		stackElements,
		{
			root: layout.root,
			collapse: layout.expanded === null ? null : collapse,
			without: (tab) =>
			{
				if (side === null) throw new Error(`${tab} is not a side panel tab`);
				const heir = groupOf(side, tab)?.tabs.find((other) => other !== tab);
				return {
					root: tilesWithout(side, [tab])(layout).root,
					renamed: heir === undefined ? null : tileOfTab(tileTab(side, tab), heir),
				};
			},
			stripOf: (tab) => (side === null ? "" : (groupOf(side, tab)?.front ?? "")),
			place: placeTab,
			join: (tab, drop) =>
			{
				joinStrip([tab], tab, drop);
			},
		},
	);
	const dropTarget = drag.target ?? tabTarget ?? keyboardPreview?.target ?? null;
	const {start: startTileDrag} = drag;

	const internal = useMemo<InternalHost>(
		() => (
		{
			draft: sessionId === null,
			definitions,
			groupFronts,
			closeTile,
			layout,
			update,
			keyboardPreview,
			setKeyboardPreview,
			announceMove,
			lastKeyboardMove,
			dropTarget,
			contentHosts,
			messageBox,
			dragging: drag.dragging,
			movingTile: drag.lifted,
			startDrag: drag.start,
			stackElements,
			expanded: layout.expanded,
			hidden,
			shellEdges,
			rowEnd,
			overlay,
			flowRoot,
			under,
			wideRow,
			phone,
			stacked,
			rootRef,
			rootSize,
			resolved,
			collapsedRef,
			collapse,
		}),
		[
			sessionId,
			definitions,
			groupFronts,
			closeTile,
			layout,
			update,
			keyboardPreview,
			announceMove,
			lastKeyboardMove,
			dropTarget,
			contentHosts,
			messageBox,
			drag.dragging,
			drag.lifted,
			drag.start,
			stackElements,
			hidden,
			shellEdges,
			rowEnd,
			overlay,
			flowRoot,
			under,
			wideRow,
			phone,
			stacked,
			rootSize,
			resolved,
			collapse,
		],
	);

	const cornerTile = layout.expanded ?? topCornerTile(layout.root, "end");
	const toggleTile =
		cornerTile !== undefined && cornerTile !== "chat" && groupFronts.has(cornerTile) ? cornerTile : "launcher";
	const sidePanel = useMemo<SidePanelApi>(() =>
	{
		const showWith = (tabs: SidePanelTabs) =>
		{
			setSide(tabs);
			if (!sideShown)
			{
				askFor("launcher");
				const widthPx = fitWidth();
				// The tiles come back in the reverse of the order the toggle hid them, each beside the one it sat by.
				update((state) =>
					focusPane(
						["launcher" as const, ...tabs.groups.map(({tile}) => tile).toReversed()].reduce(
							(next, tile) => openWithMemory(tile, widthPx)(next),
							state,
						),
						"launcher",
					),
				);
				announce("Side panel shown", "side-panel");
			}
		};
		const closeWhole = () =>
		{
			setSide(null);
			update((state) => closePane(state, "launcher"));
		};
		return {
			panel: sideShown ? side : null,
			parked: parkedSide,
			loaded: sideState.sessionId === sessionId,
			keeps: sideTabOpen,
			toggle: () =>
			{
				if (sideShown && side !== null)
				{
					setSide(hideSidePanel(side));
					update((state) =>
						[...side.groups.map(({tile}) => tile), "launcher" as const].reduce(
							(next, tile) => closePane(next, tile),
							state,
						),
					);
					announce("Side panel hidden", "side-panel");
					return;
				}
				showWith(showSidePanel(side));
			},
			openTab: (kind, at) =>
			{
				if (sideTabOpen(kind) || !openKinds.includes(kind))
				{
					const picked = pickTab(side, kind, at);
					showWith(picked);
					askFor(tileOfTab(picked, kind));
					return;
				}
				// Upstream's pane list only focuses a pane that already has its own tile, and an empty panel goes.
				const rest = side === null ? null : closeTab(side, "launcher");
				if (rest === null) closeWhole();
				else setSide(rest);
				update(openWithMemory(kind, fitWidth()));
				askFor(kind);
			},
			addTab: (kind) =>
			{
				const picked = pickTab(side, kind);
				showWith(picked);
				askFor(tileOfTab(picked, kind));
			},
			selectTab: (tab) =>
			{
				if (side !== null)
					showWith(
						{
							...selectTab(side, tab),
							hidden: false,
						},
					);
			},
			closeTab: (tab) =>
			{
				if (side === null || !beginClose([tab], () => closesRef.current?.closeTab(tab))) return;
				setSide(closeTab(side, tab));
				removeTabTiles(side, [tab]);
			},
			closeTabs: closeSideTabs,
			orderStrip: (strip, front) =>
			{
				if (side === null) return;
				const ordered = orderStrip(side, strip);
				setSide(front === undefined ? ordered : selectTab(ordered, front));
			},
			moves: (tab) => (side === null ? [] : tabMoves(side, layout, tab)),
			moveTab,
			toggleTile,
			expanded: layout.expanded !== null,
			tearOut:
			{
				move: (tab, point) =>
				{
					if (!stacked) moveTornTab(tab, point);
				},
				end: endTearOut,
			},
			dragTile: (tile, press, point) =>
			{
				if (stacked) return;
				if (layout.expanded === null)
				{
					startTileDrag(tile, press);
					return;
				}
				// The drag starts from the expanded box, so the tile stays under the pointer as it shrinks.
				startTileDrag(tile, press, point);
				flushSync(collapse);
			},
		};
	}, [
		side,
		sideShown,
		parkedSide,
		sideState.sessionId,
		sessionId,
		sideTabOpen,
		openKinds,
		setSide,
		update,
		fitWidth,
		beginClose,
		closeSideTabs,
		removeTabTiles,
		moveTab,
		toggleTile,
		layout,
		moveTornTab,
		endTearOut,
		startTileDrag,
		collapse,
		askFor,
		stacked,
	]);

	const api = useMemo<PaneHostApi>(
		() => (
		{
			layout,
			openKinds,
			isOpen: (kind) =>
				openKinds.some((id) => paneKindOf(id) === kind) || (sideShown && sideTabsOf(kind).length > 0),
			// Upstream fits only user-initiated opens; an unprompted one may draw as an overlay instead.
			openPane: (kind, options) =>
			{
				dropPushedViews([kind]);
				if (options?.unprompted !== true)
					askFor(side !== null && sideTabOpen(kind) ? tileOfTab(side, kind) : kind);
				// A pane that is a side panel tab shows there instead of opening a tile of its own.
				if (sideTabOpen(kind))
				{
					if (options?.unprompted !== true || sideShown) sidePanel.selectTab(kind);
					return;
				}
				update(openWithMemory(kind, options?.unprompted === true ? undefined : fitWidth(), options));
			},
			closePane: (...kinds) =>
			{
				// Without the main panel tile its other groups lose their strips too, which remounts their panes.
				const closing = kinds.flatMap((kind) =>
					kind === "launcher" && sideShown && side !== null
						? [...side.tabs, ...side.groups.flatMap(({tabs}) => tabs)]
						: [kind],
				);
				if (!beginClose(closing, () => closesRef.current?.closePane(...kinds))) return;
				const tabs = kinds.filter(sideTabOpen);
				const tiles = kinds.filter((kind) => !sideTabOpen(kind));
				if (side === null || tabs.length === 0)
				{
					update((state) => closePanes(state, tiles));
					return;
				}
				setSide(tabs.reduce<SidePanelTabs | null>((rest, tab) => rest && closeTab(rest, tab), side));
				removeTabTiles(side, tabs, (state) => closePanes(state, tiles));
			},
			togglePane: (kind) =>
			{
				if (kind === "launcher")
				{
					sidePanel.toggle();
					return;
				}
				const tabs = sideTabsOf(kind);
				// A strip's tile can be named after one of its tabs, which counts as a tab.
				const tiles = openKinds.filter((id) => paneKindOf(id) === kind && !sideTabOpen(id));
				const [firstTab] = tabs;
				// Upstream `toggleSidePane`: shown tabs close, a tab behind another or in a hidden panel comes up.
				const tabShown = tabs.some(
					(tab) => sideShown && side !== null && stripIn(side, tileOfTab(side, tab)).active === tab,
				);
				if (firstTab !== undefined && tiles.length === 0 && !tabShown)
				{
					sidePanel.selectTab(firstTab);
					return;
				}
				// A closed pane's toggle (its shortcut, the palette) opens it as a side panel tab, as upstream's does.
				if (firstTab === undefined && tiles.length === 0 && definitions.has("launcher"))
				{
					sidePanel.addTab(kind);
					return;
				}
				// While another pane is expanded, the toggle of an open tile only collapses that one.
				const expanded =
					layout.expanded === null ? null : paneShownIn(sideShown ? side : null, layout.expanded);
				if (tiles.length === 0 ? tabShown : expanded === null || paneKindOf(expanded) === kind)
				{
					api.closePane(...tabs, ...tiles);
					return;
				}
				const widthPx = fitWidth();
				askFor(kind);
				update((state) => togglePane(state, kind, openWithMemory(kind, widthPx)));
			},
		}),
		[
			layout,
			openKinds,
			update,
			fitWidth,
			sideShown,
			sideTabOpen,
			sideTabsOf,
			setSide,
			removeTabTiles,
			sidePanel,
			side,
			definitions,
			beginClose,
			dropPushedViews,
			askFor,
		],
	);
	const openRequestedPane = useEffectEvent((kind: PaneId) =>
	{
		if (definitions.has(kind)) api.openPane(kind);
		onRequestedPaneHandled?.();
	});
	useEffect(() =>
	{
		if (requestedPane !== undefined && loaded) openRequestedPane(requestedPane);
	}, [requestedPane, loaded]);
	/** Closes one pane and says so once it has gone, as upstream does unless the whole side panel closes with it. */
	const closeAnnounced = useCallback(
		(pane: PaneId, asTab: boolean) =>
		{
			if (closeGuards.hold([pane], () => closesRef.current?.closeAnnounced(pane, asTab))) return;
			if (asTab) sidePanel.closeTab(pane);
			else closeTile(pane);
			const panelCloses = asTab ? side !== null && closeTab(side, pane) === null : pane === "launcher";
			if (!panelCloses) announce(`Closed ${definitions.get(pane)?.title ?? pane}`, "pane");
		},
		[closeGuards, sidePanel, closeTile, side, definitions],
	);
	useLayoutEffect(() =>
	{
		closesRef.current =
		{
			closeTile,
			closeAnnounced,
			placeTab,
			joinStrip,
			moveTab,
			closeTab: sidePanel.closeTab,
			closePane: api.closePane,
		};
	});

	// ⌘\ and the palette's Close pane, upstream `closeLastPane({ignoreChatFocus: true})`: one pane, the shown tab of its strip.
	const closeShownPane = useCallback((): boolean =>
	{
		const fallback = layout.expanded ?? (sideShown ? "launcher" : openKinds.at(-1));
		const tile = isPane(layout.focused) ? layout.focused : fallback;
		if (tile === undefined) return false;
		const front = paneShownIn(sideShown ? side : null, tile);
		closeAnnounced(front, sideShown && sideTabOpen(front));
		return true;
	}, [layout.expanded, layout.focused, sideShown, openKinds, side, sideTabOpen, closeAnnounced]);

	useShortcut("close_pane", closeShownPane);

	// ⇧⌘\ and the palette's Expand/Collapse pane: collapse, else expand the focused pane, else the last open one.
	const toggleExpand = useCallback((): boolean =>
	{
		if (layout.expanded !== null)
		{
			collapse();
			return true;
		}
		const target = isPane(layout.focused) ? layout.focused : openKinds.at(-1);
		if (target === undefined) return false;
		// The keyboard expand hands focus into the pane even from the composer, which floats rather than hides.
		expandFromRef.current = parseTileId(contentHosts.tileOf(document.activeElement));
		update((state) => expandPane(state, target));
		return true;
	}, [layout.expanded, layout.focused, openKinds, collapse, update, contentHosts]);

	useShortcut("expand_collapse_pane", () =>
	{
		if (toggleExpand()) return true;
		if (onExpandWithoutPane === undefined) return false;
		onExpandWithoutPane();
		return true;
	});

	return (
		<PaneHostContext.Provider value={api}>
			<SidePanelContext.Provider value={sidePanel}>
				<PaneFilesContext value={paneFiles}>
					<PaneCloseGuardsContext value={closeGuards}>
						<ShownPanesContext value={readShownPanes}>
							<MessageBoxContext.Provider value={messageBoxHost}>
								<PaneCloseShownContext value={closeShownPane}>
									<PaneExpandToggleContext.Provider value={toggleExpand}>
										<ScrollFreezer
											contentHosts={contentHosts}
											structureKey={structureKey(layout.root)}
											liveTileIds={liveTileIds}
										/>
										{/* Upstream `tFe`'s tiles root, marked while the header is lifted, holding the wide row (`z3`) after the tiles. */}
										<div
											{...(under === null
												? {}
												:
													{
														"data-under-wide-title-row": under,
													})}
											className="relative h-full w-full"
										>
											{/* Upstream `tr`/`nr`: both boxes are always there, so switching to screens remounts no tile. */}
											<div
												ref={scrollerRef}
												className={
													stacked
														? "h-full overflow-y-auto [&_[data-tile-divider]]:invisible"
														: "contents"
												}
												onFocus={onFocus}
												onScroll={onScroll}
											>
												<div
													className={stacked ? "relative" : "contents"}
													style={
														stacked
															?
																{
																	height: `${screens * 100}%`,
																}
															: undefined
													}
												>
													<StackView
														stack={drawnRoot}
														path={[]}
														orderKey=""
														aheadKey=""
														host={internal}
													/>
												</div>
												{stacked && (
													<div ref={jumpRef} className="sticky bottom-0 h-0">
														<NeedsInputButton
															visible={showJump}
															pointsUp={chatIs !== "below"}
															onClick={showChat}
														/>
													</div>
												)}
											</div>
											{/* The lifted header sits outside the chat slot, so the row carries the overlay mark and the titlebar
					    shift itself for the trail's code-clear-of-overlay rule, and is the lifted-start-row container under
					    which the trail drops its start pad at 12rem. */}
											{wideVariant !== null && (
												<div
													ref={setRowEl}
													data-wide-title-row=""
													{...(drawn === null
														? {}
														:
															{
																"data-pane-overlay": "",
															})}
													className="@container/lifted-start-row absolute inset-x-0 top-0 px-2"
													style={wideRowStyle(hidden.has("chat"), drawn)}
													inert={hidden.has("chat")}
												/>
											)}
										</div>
										<MoveStatus host={internal} />
										{[...mountedTiles, ...parkedTiles].map((tileId, index) => (
											<TileContent
												key={contentHosts.keyOf(tileId)}
												tileId={tileId}
												parked={index >= mountedTiles.length}
												host={internal}
												chat={children}
											/>
										))}
									</PaneExpandToggleContext.Provider>
								</PaneCloseShownContext>
							</MessageBoxContext.Provider>
						</ShownPanesContext>
					</PaneCloseGuardsContext>
				</PaneFilesContext>
			</SidePanelContext.Provider>
		</PaneHostContext.Provider>
	);
}
