import
{
	type ComponentProps,
	Fragment,
	type KeyboardEvent,
	type ReactNode,
	type RefObject,
	useCallback,
	useContext,
	useEffect,
	useId,
	useImperativeHandle,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import {X} from "lucide-react";

import {useIsMac} from "../hooks/use-is-mac";
import {useShortcutKeys} from "../hooks/use-shortcut";
import {ICON_GLYPHS} from "../lib/icon-glyphs";
import {announce} from "../lib/live-announcer";
import {SUPPRESS_NATIVE_MENU_POPUP_PROPS} from "../lib/native-context-menu";
import {type PaneId, paneKindOf} from "../lib/pane-layout";
import type {ShortcutId} from "../lib/shortcuts/registry";
import
{
	type CloseRow,
	closeRowTargets,
	flattenStrip,
	overflowWindow,
	paneOfStripId,
	shownStripId,
	type SidePanelTabs,
	stepTarget,
	stripIn,
	type TabMove,
	tileOfTab,
} from "../lib/side-panel-tabs";
import {requestFilesFocus} from "./panes/files-filter-focus";
import {keepFocusOnPress} from "./panes/keep-focus-on-press";
import {type PaneChrome, type PaneDefinition, usePaneDefinitions, registerPane} from "./panes/pane-registry";
import {BOX_ROOM_SCROLL_CLASS, PANE_HEADER_ICON_BUTTON_CLASS} from "./panes/pane-classes";
import {PaneCrashBoundary} from "./panes/pane-crash-boundary";
import {type BlankMenuHandle, PaneHeaderRow} from "./panes/pane-header-row";
import {SidePanelTileContext, usePaneHost, useSidePanel} from "./panes/pane-host-context";
import {InlineRenameInput} from "./inline-rename-input";
import {virtualAnchor} from "./palette-row-actions-geometry";
import {PanePagesContext, type PanePagesApi, type PublishedPages} from "./panes/pane-pages-context";
import {UnderTabStripContext} from "./panes/under-tab-strip-context";
import {SessionRailToggle} from "./session-rail/session-rail-slot";
import {sidePanelItems, type SidePanelFacts, SidePanelFactsSchema, type SidePanelItem} from "./side-panel-items";
import {CdsButton} from "./ui/button";
import {DisabledReason} from "./ui/disabled-reason";
import {Icon} from "./ui/icon";
import
{
	ContextMenu,
	ContextMenuTrigger,
	Menu,
	MenuContent,
	MenuItem,
	MenuSeparator,
	MenuSub,
	MenuSubContent,
	MenuSubTrigger,
	MenuTrigger,
} from "./ui/menu";
import {inlineEndSide} from "./ui/menu-anchor";
import {Separator} from "./ui/separator";
import {Shortcut} from "./ui/shortcut";
import {Tooltip} from "./ui/tooltip";
import {useRenameAfterMenuClose} from "./use-rename-after-menu-close";
import {slideTabs, useStripDrag} from "./use-strip-drag";

interface LauncherActions
{
	/** Opens the side chat (⌘;), which docks as a tab of the panel. */
	onOpenSideChat: (() => void) | undefined;
	/** Hides the header and footer, the local-only row View options used to hold. */
	onExpandChat: (() => void) | undefined;
}

/**
 * A row of the empty panel's list (upstream `P`): a full-width lg ghost cds Button on a one-cell grid. The visible
 * shortcut hint overlays the row's end, and an invisible twin inside the button reserves its width.
 */
function LauncherRow({
	label,
	icon: Glyph,
	shortcut,
	status,
	onSelect,
}: {
	label: string;
	icon: SidePanelItem["icon"];
	shortcut?: ShortcutId | undefined;
	/** Footnote text after the label, e.g. "2 running". */
	status?: string | undefined;
	onSelect: () => void;
})
{
	const name = (
		<span dir="auto" className="block min-w-0 truncate">
			<span className="font-normal">{label}</span>
		</span>
	);
	return (
		<li className="grid min-w-0 grid-cols-1 items-center">
			<CdsButton
				variant="ghost"
				size="lg"
				icon={<Glyph aria-hidden="true" />}
				onClick={onSelect}
				className="col-start-1 row-start-1 w-full justify-start text-start"
			>
				<span className="flex min-w-0 items-center gap-2">
					{status === undefined ? (
						name
					) : (
						<span
							className={`-my-1 box-content flex h-lh min-w-0 flex-wrap items-baseline gap-2 overflow-clip py-1 ${shortcut === undefined ? "" : "not-touch:-me-1.5"}`}
						>
							{name}
							<span className="shrink-0 text-footnote text-secondary tabular-nums">{status}</span>
						</span>
					)}
					{shortcut !== undefined && (
						<ShortcutHint id={shortcut} className="invisible shrink-0 touch:hidden" />
					)}
				</span>
			</CdsButton>
			{shortcut !== undefined && (
				<ShortcutHint
					id={shortcut}
					className="pointer-events-none col-start-1 row-start-1 me-2.5 justify-self-end touch:hidden"
				/>
			)}
		</li>
	);
}

interface AddMenuItemProps
{
	label: string;
	icon: SidePanelItem["icon"];
	onSelect: () => void;
}

/** A + menu row that opens a pane or Side chat, with its global shortcut as the trailing hint. */
function AddMenuItem({
	shortcut,
	...props
}: AddMenuItemProps &
{
	shortcut?: ShortcutId | undefined;
})
{
	return shortcut === undefined ? <AddMenuRow {...props} /> : <AddMenuShortcutRow {...props} shortcut={shortcut} />;
}

function AddMenuShortcutRow({
	shortcut,
	...props
}: AddMenuItemProps &
{
	shortcut: ShortcutId;
})
{
	const {keys} = useShortcutKeys(shortcut);
	return <AddMenuRow {...props} keys={keys} />;
}

function AddMenuRow({
	label,
	icon: Glyph,
	keys,
	onSelect,
}: AddMenuItemProps &
{
	keys?: string;
})
{
	return (
		<MenuItem
			icon={<Glyph aria-hidden="true" className="size-4" />}
			onSelect={onSelect}
			{...(keys === undefined
				? {}
				:
					{
						shortcut: keys,
					})}
		>
			{label}
		</MenuItem>
	);
}

function ShortcutHint({id, className}: {id: ShortcutId; className: string})
{
	const {keys} = useShortcutKeys(id);
	return <Shortcut keys={keys} variant="text" hidden className={className} />;
}

/** The pane rows the session offers, upstream's `UP` item builder shared by the empty panel and the + menu. */
function usePanelItems(facts: SidePanelFacts): SidePanelItem[]
{
	const host = usePaneHost();
	const definitions = usePaneDefinitions();
	return sidePanelItems(
		{
			registered: new Set(definitions.kinds()),
			isOpen: host.isOpen,
			facts,
		},
	);
}

/** Opens a pane picked from the empty panel or the + menu; Files comes up on its list with the filter focused. */
function pickPane(side: ReturnType<typeof useSidePanel>, kind: PaneId, at?: PaneId): void
{
	if (kind === "files") requestFilesFocus("list");
	side.openTab(kind, at);
}

/**
 * Upstream's empty panel body: a centered column listing what the panel can show. Picking a
 * pane opens it as the first tab; Side chat and Expand chat close the empty
 * panel first.
 */
function SidePanelLauncher({facts, actions}: {facts: SidePanelFacts; actions: LauncherActions})
{
	const side = useSidePanel();
	const items = usePanelItems(facts);
	const closeThen = (action: () => void) => () =>
	{
		side.closeTab("launcher");
		action();
	};
	const {onOpenSideChat, onExpandChat} = actions;
	const rows = items.map((item) => (
		<LauncherRow
			key={item.kind}
			label={item.label}
			icon={item.icon}
			shortcut={item.shortcut}
			status={item.running === undefined ? undefined : `${item.running} running`}
			onSelect={() =>
			{
				pickPane(side, item.kind);
			}}
		/>
	));
	const sideChat =
		onOpenSideChat === undefined ? null : (
			<LauncherRow
				key="side-chat"
				label="Side chat"
				icon={ICON_GLYPHS.Chats}
				shortcut="toggle_side_chat"
				onSelect={closeThen(onOpenSideChat)}
			/>
		);
	// Upstream lists Side chat right after Changes and Files.
	const mainCount = items.filter((item) => item.kind === "changes" || item.kind === "files").length;
	return (
		<div className="grid h-full grid-cols-1 place-items-center overflow-auto p-6">
			<div className="flex w-70 max-w-full flex-col gap-1">
				<ul role="list" aria-label="Open in the side panel" className="flex flex-col">
					{rows.slice(0, mainCount)}
					{sideChat}
					{rows.slice(mainCount)}
				</ul>
				{onExpandChat !== undefined && (
					<>
						<Separator />
						<ul role="list" className="flex flex-col">
							<LauncherRow
								label="Expand chat"
								icon={ICON_GLYPHS.Expand}
								shortcut="expand_collapse_pane"
								onSelect={closeThen(onExpandChat)}
							/>
						</ul>
					</>
				)}
			</div>
		</div>
	);
}

const NEW_TAB_LABEL = "New tab";

/** The tab fills its box and takes its hover, so the X laid over its end stays inside the fill. */
const TAB_CLASS =
	"flex grow h-[var(--cds-h-control)] min-w-0 cursor-pointer items-center gap-1.5 rounded-[var(--upstream-radius)] ps-2.25 text-body text-secondary outline-none group-hover/tab:bg-fill-ghost-hover aria-selected:bg-fill-ghost-hover aria-selected:text-primary";

/**
 * Upstream's `view-tab-close`: a plain button, not a cds Button. A 22px square laid over the tab, 5px in from its end,
 * 2px less round than the tab, in primary ink with a 16px X. The tab's end padding keeps the label clear of it.
 */
const TAB_CLOSE_CLASS =
	"absolute end-1.25 top-1/2 grid size-5.5 -translate-y-1/2 cursor-pointer place-items-center rounded-[calc(var(--upstream-radius)-2px)] text-primary before:absolute before:-inset-px hover:bg-fill-ghost-selected focus-visible:shadow-focus focus-visible:outline-hidden touch:before:-inset-1.25";

/**
 * An unselected tab's X, unseen until its box sets `--vtb-x`: hovered, or its tab has keyboard focus. On touch it stays
 * unseen and takes no press, so a tap there selects the tab, whose X then shows.
 */
const UNSELECTED_TAB_CLOSE_CLASS = `${TAB_CLOSE_CLASS} opacity-[var(--vtb-x,0)] focus:opacity-100 touch:not-focus:pointer-events-none touch:not-focus:opacity-0`;

const CLOSE_HINT = "Press Delete or Backspace to close the tab.";

const MOVE_HINT = "Press Control+Shift+Left Arrow or Right Arrow to move the tab.";

/** The pages the side panel's paged panes publish now, by pane. */
type StripPages = Partial<Record<PaneId, PublishedPages>>;

/** The pages published in every strip of the panel, read at pick time: a + menu can pick a pane another strip holds. */
type PanelPages = RefObject<StripPages>;

/** Upstream vtb's overflow trigger: an icon-only CaretDown labelled and tooltipped "More tabs". */
const MORE_TABS_LABEL = "More tabs";

/**
 * The strip's overflow state: the tabs in the More tabs menu, the spare px each tab left gets (`px`, upstream's
 * `data-vtb-stretch`) laid as its min width, and the end slack, room past the last tab so the list can scroll a tab
 * start to its edge (upstream's `data-vtb-end-slack`).
 */
interface StripLayout
{
	hidden: readonly string[];
	stretch: ReadonlyMap<
		string,
		{
			px: number;
			minWidth: number;
		}
	>;
	slack: number;
}

const NO_OVERFLOW: StripLayout =
{
	hidden: [],
	stretch: new Map(),
	slack: 0,
};

function sameLayout(a: StripLayout, b: StripLayout): boolean
{
	return (
		a.slack === b.slack &&
		a.hidden.join("\0") === b.hidden.join("\0") &&
		a.stretch.size === b.stretch.size &&
		[...a.stretch].every(([id, share]) =>
		{
			const other = b.stretch.get(id);
			return other?.px === share.px && other.minWidth === share.minWidth;
		})
	);
}

/**
 * Upstream `q`'s measure: each tab's box from the list's start edge (the right edge in RTL, where the list scrolls
 * to negative offsets) without the stretch laid on it, then the overflow window, whose scroll lands on the list.
 */
function measureStrip(list: HTMLElement, bar: HTMLElement | null, active: string): StripLayout
{
	const rtl = getComputedStyle(list).direction === "rtl";
	let laid = 0;
	const spans = [...list.querySelectorAll<HTMLElement>(":scope > [data-vtb-id]")].flatMap((box) =>
	{
		const id = box.dataset["vtbId"];
		if (id === undefined) return [];
		const own = Number(box.dataset["vtbStretch"]) || 0;
		const start = (rtl ? list.clientWidth - box.offsetLeft - box.offsetWidth : box.offsetLeft) - laid;
		laid += own;
		return [
			{
				id,
				start,
				end: start + box.offsetWidth - own,
				own,
			},
		];
	});
	const button = bar?.querySelector<HTMLElement>(":scope > [data-vtb-overflow]");
	const overflowRoom =
		bar === null || button === null || button === undefined
			? 0
			: button.offsetWidth + (parseFloat(getComputedStyle(bar).columnGap) || 0);
	const {scroll, hidden, stretch} = overflowWindow(
		{
			spans,
			active,
			width: list.clientWidth,
			overflowRoom,
			scrolled: Math.abs(list.scrollLeft),
		},
	);
	const laidScroll = rtl ? -scroll : scroll;
	if (Math.abs(list.scrollLeft - laidScroll) > 1) list.scrollLeft = laidScroll;
	return {
		hidden,
		stretch: new Map(
			spans.flatMap((span) =>
			{
				const px = stretch.get(span.id);
				return px === undefined
					? []
					: [
							[
								span.id,
								{
									px,
									minWidth: span.end - span.start + px,
								},
							],
						];
			}),
		),
		slack: scroll > 0 || hidden.length > 0 ? list.clientWidth : 0,
	};
}

/**
 * Upstream code-pack-65247's `tabs-row` container rules (`_twoTabs`…`_fiveOrMoreTabs`): once the strip is narrower
 * than its tab count allows, each tab drops its lead icon (`[data-vtb-lead]`) so the labels keep the room.
 */
function leadFitClass(count: number): string
{
	if (count <= 1) return "";
	if (count === 2) return "@max-[16rem]/tabs-row:[&_[data-vtb-lead]]:hidden";
	if (count === 3) return "@max-[23rem]/tabs-row:[&_[data-vtb-lead]]:hidden";
	if (count === 4) return "@max-[30rem]/tabs-row:[&_[data-vtb-lead]]:hidden";
	return "@max-[37rem]/tabs-row:[&_[data-vtb-lead]]:hidden";
}

/** Where each tab-walking key moves focus from tab `index` of `count`. */
const TAB_KEY_STEPS: Partial<Record<string, (index: number, count: number) => number>> =
{
	ArrowRight: (index, count) => (index + 1) % count,
	ArrowLeft: (index, count) => (index - 1 + count) % count,
	Home: () => 0,
	End: (_index, count) => count - 1,
};

/** The rename input's name, whatever the page is; the menu row reads just "Rename". */
const RENAME_LABEL = "Rename tab";

/** Upstream's Move to rows, in order. In RTL the edges' targets swap, not their labels. */
const MOVE_ROWS: ReadonlyArray<
{
	label: string;
	ltr: TabMove;
	rtl: TabMove;
}> = [
	{
		label: "Left",
		ltr: "left",
		rtl: "right",
	},
	{
		label: "Right",
		ltr: "right",
		rtl: "left",
	},
	{
		label: "Top",
		ltr: "top",
		rtl: "top",
	},
	{
		label: "Bottom",
		ltr: "bottom",
		rtl: "bottom",
	},
	{
		label: "Below side panel",
		ltr: "below",
		rtl: "below",
	},
	{
		label: "Side panel",
		ltr: "panel",
		rtl: "panel",
	},
];

const STEPS = [-1, 1] as const;

type Step = (typeof STEPS)[number];

/** A row of a tab's menu; `run` is undefined for a step that is not possible now, which is shown disabled. */
interface TabMenuRow
{
	label: string;
	run: (() => void) | undefined;
}

interface TabMenu
{
	/** The tab's name, which names the menu too. */
	label: string;
	closeRows: readonly TabMenuRow[];
	/** Starts the rename, when the tab can be renamed. */
	onRename: (() => void) | undefined;
	pageItems: ReactNode;
	/** Move left and Move right; empty when the tab can go neither way. */
	stepRows: readonly TabMenuRow[];
	/** Counts the tabs that move together, a paged pane's pages. */
	moveLabel: string;
	/** The places Move to offers. */
	moveRows: readonly TabMenuRow[];
	/** The tab is being renamed, so a right-click belongs to its input. */
	renaming: boolean;
	onOpenChange: (open: boolean) => void;
	/** Runs once the menu has finished closing. */
	onClosed: () => void;
}

function hasMenu(menu: TabMenu): boolean
{
	return (
		!menu.renaming &&
		(menu.closeRows.length > 0 ||
			menu.onRename !== undefined ||
			menu.pageItems !== null ||
			menu.stepRows.length > 0 ||
			menu.moveRows.length > 0)
	);
}

function menuItemsOf(rows: readonly TabMenuRow[]): ReactNode
{
	return rows.map(({label, run}) => (
		<MenuItem key={label} disabled={run === undefined} onSelect={() => run?.()}>
			{label}
		</MenuItem>
	));
}

/** A submenu of plain rows, left out when it has none. */
function RowsSubmenu({label, rows}: {label: string; rows: readonly TabMenuRow[]})
{
	return (
		rows.length > 0 && (
			<MenuSub>
				<MenuSubTrigger>{label}</MenuSubTrigger>
				<MenuSubContent>{menuItemsOf(rows)}</MenuSubContent>
			</MenuSub>
		)
	);
}

/**
 * A strip tab's presentational box and its menu, hung from the box as upstream's is (`Gr`, cfe7c4b3b): the close rows,
 * then Rename with the page's own items, then Reorder and Move to.
 */
function StripTabBox({
	menu,
	...box
}: ComponentProps<"div"> &
{
	menu: TabMenu;
})
{
	const boxRef = useRef<HTMLDivElement>(null);
	const rename = useRenameAfterMenuClose(() => menu.onRename?.());
	const sections = [
		{
			key: "close",
			rows: menu.closeRows.length > 0 && menuItemsOf(menu.closeRows),
		},
		{
			key: "own",
			rows: (menu.onRename !== undefined || menu.pageItems !== null) && (
				<>
					{menu.onRename !== undefined && <MenuItem onSelect={rename.requestRename}>Rename</MenuItem>}
					{menu.pageItems}
				</>
			),
		},
		{
			key: "end",
			rows: (menu.stepRows.length > 0 || menu.moveRows.length > 0) && (
				<>
					<RowsSubmenu label="Reorder" rows={menu.stepRows} />
					<RowsSubmenu label={menu.moveLabel} rows={menu.moveRows} />
				</>
			),
		},
	].filter(({rows}) => rows !== false);
	return (
		<ContextMenu
			disabled={!hasMenu(menu)}
			onOpenChange={menu.onOpenChange}
			onOpenChangeComplete={(open) =>
			{
				rename.onOpenChangeComplete(open);
				if (!open) menu.onClosed();
			}}
		>
			<ContextMenuTrigger ref={boxRef} {...box} />
			<MenuContent
				anchor={boxRef}
				sideOffset={4}
				alignOffset={0}
				finalFocus={rename.finalFocus}
				popupProps={
				{
					...SUPPRESS_NATIVE_MENU_POPUP_PROPS,
					"aria-label": menu.label,
					"data-vtb-menu": "",
				}}
			>
				{sections.map(({key, rows}, index) => (
					<Fragment key={key}>
						{index > 0 && <MenuSeparator />}
						{rows}
					</Fragment>
				))}
			</MenuContent>
		</ContextMenu>
	);
}

/** Opens a tab's menu from the keyboard or a tap, the way a right-click on it does. */
function openTabMenu(tab: HTMLElement): void
{
	tab.dispatchEvent(
		new MouseEvent(
			"contextmenu",
			{
				bubbles: true,
				cancelable: true,
				button: -1,
			},
		),
	);
}

/**
 * Upstream c3afa59a6's side panel strip: a tab per pane (none while the panel is empty), a paged pane's own tabs
 * standing in for it, then the + button whose menu (`vS`) lists Files and the panes and Side chat not yet
 * open ("Every view is open" at the cap).
 * Each tab is upstream's vertical tab bar pill: a presentational `[data-vtb-id]` box holding the `role=tab` and an
 * X kept out of the tab order and the accessibility tree, so the tablist owns only tabs; Delete or Backspace
 * closes from the keyboard (the side chat strip's shape). The outer element is upstream's frame wrapper, marked
 * `data-side-panel-strip`; the tab bar inside it is the `tabs-row` container `leadFitClass` measures against.
 */
function SidePanelStrip({
	tile,
	panel,
	pages,
	panelPages,
	facts,
	actions,
	blankMenuRef,
}: {
	/** The tile the strip heads: `launcher` for the main one, whose frame mark is empty. */
	tile: PaneId;
	panel: SidePanelTabs;
	pages: StripPages;
	panelPages: PanelPages;
	facts: SidePanelFacts;
	actions: LauncherActions;
	/** Opens the New tab menu for a right-click on the header row's blank space. */
	blankMenuRef: RefObject<BlankMenuHandle | null>;
})
{
	const side = useSidePanel();
	const host = usePaneHost();
	const definitions = usePaneDefinitions();
	const items = usePanelItems(facts);
	const icons = new Map(items.map((item) => [item.kind, item.icon]));
	// Files stays while it is open, as upstream's does: picking it leads back to its list and filter.
	// Changes is offered beside another repository's Changes, being the cwd's.
	const offered = items.filter(({kind}) => kind === "files" || !(host.openKinds.includes(kind) || side.keeps(kind)));
	const {onOpenSideChat} = actions;
	const offersSideChat = onOpenSideChat !== undefined && !host.isOpen("side-chat");
	// An open pane's own "New …" entry (upstream's `shellMenu`), which shows the pane and adds a tab to it.
	const creates = panel.tabs.flatMap((kind) =>
	{
		const create = pages[kind]?.create;
		return create === undefined
			? []
			: [
					{
						...create,
						kind,
					},
				];
	});
	const capped = offered.length === 0 && !offersSideChat && creates.length === 0;
	const [addMenuOpen, setAddMenuOpen] = useState(false);
	/** Where a right-click on the blank row opened the New tab menu; kept while it closes, so it fades out in place. */
	const [addMenuPoint, setAddMenuPoint] = useState<
	{
		x: number;
		y: number;
	} | null>(null);
	const addMenuAnchor = useMemo(
		() =>
			addMenuPoint === null
				? undefined
				: virtualAnchor(
						{
							...addMenuPoint,
							width: 0,
							height: 0,
						},
					),
		[addMenuPoint],
	);
	const changeAddMenuOpen = (open: boolean) =>
	{
		if (open) setAddMenuPoint(null);
		setAddMenuOpen(open);
	};
	useImperativeHandle<BlankMenuHandle | null, BlankMenuHandle | null>(
		blankMenuRef,
		() =>
			capped
				? null
				:
					{
						openAt: (x, y) =>
						{
							setAddMenuPoint(
								{
									x,
									y,
								},
							);
							setAddMenuOpen(true);
						},
					},
		[capped],
	);
	const hintId = useId();
	const stripRef = useRef<HTMLDivElement>(null);
	const listRef = useRef<HTMLDivElement>(null);
	const isMac = useIsMac();
	const strip = flattenStrip(panel.tabs, panel.order, pages);
	const shownId = shownStripId(panel.active, pages);
	const stripKey = strip.join("\0");
	/** The tab being renamed, and its own width beforehand, without a stretch: the field keeps at least that much. */
	const [renaming, setRenaming] = useState<
	{
		id: string;
		width: number;
	} | null>(null);
	const pointerType = useRef("");
	/** The tab a double-click would rename: the shown tab, when a press other than a touch began on it. */
	const renamesOnDoubleClick = useRef<string | null>(null);
	const startRename = (id: string) =>
	{
		const box = listRef.current?.querySelector<HTMLElement>(`[data-vtb-id="${CSS.escape(id)}"]`);
		// The tab can close while its menu does.
		if (box)
			setRenaming(
				{
					id,
					width: box.offsetWidth - (stretch.get(id)?.px ?? 0),
				},
			);
	};
	const paneIcon = (pane: PaneId) =>
	{
		const Glyph = icons.get(paneKindOf(pane));
		return Glyph === undefined ? undefined : <Glyph aria-hidden="true" className="size-4 shrink-0" />;
	};
	/** What a strip id shows and does: a pane's own tab, or a page of the pane that published it. */
	const tabOf = (id: string) =>
	{
		const {pane, page} = paneOfStripId(id);
		const paged = pages[pane];
		const pageTab = paged?.tabs.find((tab) => tab.id === page);
		if (page === null || paged === undefined || pageTab === undefined)
		{
			return {
				label: definitions.get(pane)?.title ?? pane,
				icon: paneIcon(pane),
				select: () =>
				{
					side.selectTab(pane);
					paged?.openPaneTab?.();
				},
				close: () =>
				{
					if (paged === undefined || paged.tabs.length === 0 || paged.closePaneTab === undefined)
					{
						side.closeTab(pane);
						return;
					}
					// The pane's next page goes beside its others, not where this tab was.
					side.orderStrip(strip.filter((tab) => tab !== pane));
					paged.closePaneTab();
				},
				page: null,
				reselect: undefined,
			};
		}
		const showPane = () =>
		{
			if (panel.active !== pane) side.selectTab(pane);
		};
		const pinned = pageTab.pinned === true;
		const {keep, rename, reselect} = paged;
		return {
			label: pageTab.label,
			icon: pageTab.icon ?? paneIcon(pane),
			select: () =>
			{
				showPane();
				paged.activate(page);
			},
			close: pinned
				? undefined
				: () =>
					{
						const closesPane =
							paged.closesWithLastPage === true &&
							paged.tabs.length === 1 &&
							paged.activeId !== null &&
							!paged.showPaneTab;
						if (!closesPane)
						{
							paged.close(page);
							return;
						}
						leaving.current.add(pane);
						paged.closeMany([page], null, () =>
						{
							leaving.current.delete(pane);
						});
					},
			reselect:
				reselect === undefined
					? undefined
					: () =>
						{
							reselect(page);
						},
			page:
			{
				name: pageTab.name,
				detail: pageTab.detail,
				preview: pageTab.preview,
				status: pageTab.status,
				menuItems: paged.renderTabMenuItems(page, showPane),
				keep:
					keep === undefined
						? undefined
						: () =>
							{
								keep(page);
							},
				rename:
					pinned || rename === undefined
						? undefined
						: (name: string) =>
							{
								rename(page, name);
							},
			},
		};
	};
	// Upstream's vtb overflow: the tabs past the strip's edge go invisible and into the More tabs menu, and the tabs
	// left share the spare width up to the edge.
	const [layout, setLayout] = useState<StripLayout>(NO_OVERFLOW);
	const {hidden, stretch, slack} = layout;
	const stretchKey = [...stretch].map(([id, share]) => `${id}:${share.px}:${share.minWidth}`).join();
	useLayoutEffect(() =>
	{
		const list = listRef.current;
		if (list === null) return undefined;
		const measure = () =>
		{
			const next = measureStrip(list, stripRef.current, shownId);
			setLayout((previous) => (sameLayout(previous, next) ? previous : next));
		};
		measure();
		const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
		observer?.observe(list);
		for (const box of list.querySelectorAll(":scope > [data-vtb-id]")) observer?.observe(box);
		return () =>
		{
			observer?.disconnect();
		};
	}, [stripKey, shownId, stretchKey, slack]);
	const overflowed = strip.filter((tab) => hidden.includes(tab));
	const closable = (id: string) => tabOf(id).close !== undefined;
	const isFixed = (id: string) =>
	{
		const {pane, page} = paneOfStripId(id);
		return pages[pane]?.tabs.some((entry) => entry.id === page && entry.pinned === true) === true;
	};
	/** The move one step makes, when it is possible. */
	const stepOf = (id: string, step: Step): (() => void) | undefined =>
	{
		const target = stepTarget(
			strip,
			id,
			step,
			{
				hidden,
				fixed: isFixed,
			},
		);
		if (target === undefined) return undefined;
		return () =>
		{
			moveTo(id, target);
		};
	};
	/** The strip with `id` at `index`, which moves a page in its pane too. */
	const placeAt = (id: string, index: number): string[] =>
	{
		const {pane, page} = paneOfStripId(id);
		const paged = pages[pane];
		const next = strip.filter((tab) => tab !== id).toSpliced(index, 0, id);
		if (page !== null && paged !== undefined)
		{
			const own = next.flatMap((tab) =>
			{
				const at = paneOfStripId(tab);
				return at.pane === pane && at.page !== null ? [at.page] : [];
			});
			const delta = own.indexOf(page) - paged.tabs.findIndex((tab) => tab.id === page);
			if (delta !== 0) paged.reorder(page, delta);
		}
		return next;
	};
	/** Upstream's `onReorder`: the tab moves and is announced, a preview is kept, and the strip's order is stored. */
	const moveTo = (id: string, index: number) =>
	{
		const {page} = tabOf(id);
		moved.current =
		{
			id,
			from: strip.indexOf(id),
		};
		const next = placeAt(id, index);
		if (page?.preview === true) page.keep?.();
		side.orderStrip(next);
	};
	/**
	 * A pick in the More tabs menu (upstream's `onReorder` with "pick"): the tab takes the last place in view and shows,
	 * with nothing announced and a preview left one. A fixed tab only shows.
	 */
	const pickHidden = (id: string) =>
	{
		const last = strip.findLastIndex((tab) => !isFixed(tab) && !hidden.includes(tab));
		if (last === -1 || isFixed(id))
		{
			tabOf(id).select();
			return;
		}
		moved.current = null;
		const {pane, page} = paneOfStripId(id);
		side.orderStrip(placeAt(id, strip.indexOf(id) < last ? last - 1 : last), pane);
		if (page !== null) pages[pane]?.activate(page);
	};
	// A moved tab is announced once it has its new place and no menu is open, which would hide the announcer.
	const [menuId, setMenuId] = useState<string | null>(null);
	const openMenu = useRef<string | null>(null);
	const moved = useRef<
	{
		id: string;
		from: number;
	} | null>(null);
	const sayMoved = () =>
	{
		// The strip takes its new order before the pane publishes its pages in theirs, so wait for the place to change.
		if (moved.current === null || strip.indexOf(moved.current.id) === moved.current.from) return;
		const {id} = moved.current;
		// A menu that closed its own tab went with it, and never says it closed.
		if (openMenu.current !== null && strip.includes(openMenu.current)) return;
		moved.current = null;
		announce(`Moved tab ${tabOf(id).label}, ${strip.indexOf(id) + 1} of ${strip.length}`, "side-panel-tab");
	};
	const moveStep = (move: () => void) =>
	{
		const list = listRef.current;
		if (list !== null) slideTabs(list, move);
	};
	const drag = useStripDrag(
		listRef,
		{
			shownId,
			select: (id) =>
			{
				tabOf(id).select();
			},
			drop: (id, target) =>
			{
				moveTo(id, strip.indexOf(target));
			},
			expanded: side.expanded,
			dragTile: (press, point) =>
			{
				if (panel.tabs.length > 1) return false;
				side.dragTile(tile, press, point);
				return true;
			},
			tearOut: (id, start, point) =>
			{
				side.tearOut.move(
					{
						pane: paneOfStripId(id).pane,
						label: tabOf(id).label,
						start,
					},
					point,
				);
			},
			endTearOut: side.tearOut.end,
		},
	);
	useEffect(() =>
	{
		sayMoved();
	});
	// Panes that close along with their last page, which a pane may close late (a shell first has to end) or not at all.
	const leaving = useRef(new Set<PaneId>());
	useLayoutEffect(() =>
	{
		const emptied = [...leaving.current].filter((kind) => (pages[kind]?.tabs.length ?? 0) === 0);
		if (emptied.length === 0) return;
		for (const kind of emptied) leaving.current.delete(kind);
		side.closeTabs(emptied, panel.active);
	}, [pages, side, panel.active]);
	/** Picks a pane from the + menu; Files' own tab, which its shown page gives way to, goes last in the strip that holds Files. */
	const pickOffered = (kind: PaneId) =>
	{
		if (kind === "files" && side.panel !== null && panelPages.current.files?.canOpenPaneTab === true)
		{
			const holder = stripIn(side.panel, tileOfTab(side.panel, "files"));
			const filesStrip = flattenStrip(holder.tabs, holder.order, panelPages.current);
			if (!filesStrip.includes("files"))
			{
				requestFilesFocus("list");
				side.orderStrip([...filesStrip, "files"], "files");
				return;
			}
		}
		pickPane(side, kind, tile === "launcher" ? undefined : panel.active);
	};
	/** Closes a menu row's tabs, and shows the tab whose menu it was if the shown one goes. */
	const closeTargets = (targets: readonly string[], keptId: string | null) =>
	{
		const kept = keptId === null ? null : paneOfStripId(keptId);
		const keptPages = kept?.page == null ? undefined : pages[kept.pane];
		if (kept?.page != null && keptPages?.tabs.some((tab) => tab.id === kept.page && tab.preview) === true)
			keptPages.keep?.(kept.page);
		const shownGoes = targets.includes(shownId);
		const closing = targets.map(paneOfStripId);
		const closingPanes = new Set(closing.map(({pane}) => pane));
		const whole: PaneId[] = [];
		const uncovered: PaneId[] = [];
		for (const pane of closingPanes)
		{
			const paged = pages[pane];
			if (paged === undefined || paged.tabs.length === 0)
			{
				whole.push(pane);
				continue;
			}
			const own = closing.flatMap((id) => (id.pane === pane && id.page !== null ? [id.page] : []));
			const left = paged.tabs.filter((tab) => !own.includes(tab.id));
			const paneTabGoes = targets.includes(pane);
			const paneTabStays = !paneTabGoes && strip.includes(pane);
			if (left.length === 0 && !paneTabStays) leaving.current.add(pane);
			if (paneTabGoes && left.length > 0 && paged.closePaneTab !== undefined)
			{
				// Upstream's `kf`: the pane shows the page its own tab covered, not the one whose menu it was.
				if (own.length > 0) paged.closeMany(own, null, () => {});
				paged.closePaneTab();
				uncovered.push(pane);
				continue;
			}
			const keptHere = kept?.pane === pane ? kept.page : null;
			const activeGoes = shownGoes || (paged.activeId !== null && own.includes(paged.activeId));
			paged.closeMany(
				own,
				// Without its own tab the pane has to show one of its pages.
				(activeGoes ? keptHere : null) ?? (paneTabGoes ? (left[0]?.id ?? null) : null),
				() =>
				{
					leaving.current.delete(pane);
				},
			);
		}
		if (shownGoes && kept?.page != null && !closingPanes.has(kept.pane)) keptPages?.activate(kept.page);
		const front = shownGoes && kept !== null ? kept.pane : panel.active;
		if (uncovered.length > 0)
			side.closeTabs(
				whole,
				front,
				strip.filter((id) => !uncovered.some((pane) => pane === id)),
			);
		else if (whole.length > 0 || front !== panel.active) side.closeTabs(whole, front);
	};
	const menuOf = (id: string): TabMenu =>
	{
		const {label, close, page} = tabOf(id);
		const rtl = inlineEndSide() === "left";
		const closeMany = (row: CloseRow, rowLabel: string): TabMenuRow[] =>
		{
			const targets = closeRowTargets(strip, row, id, closable);
			return targets.length === 0
				? []
				: [
						{
							label: rowLabel,
							run: () =>
							{
								closeTargets(targets, row === "all" ? null : id);
							},
						},
					];
		};
		const stepRows = (rtl ? STEPS.toReversed() : STEPS).map((step, index) =>
		{
			const move = stepOf(id, step);
			return {
				label: index === 0 ? "Move left" : "Move right",
				run:
					move === undefined
						? undefined
						: () =>
							{
								moveStep(move);
							},
			};
		});
		const {pane, page: pageId} = paneOfStripId(id);
		const moves = side.moves(pane);
		const movingTabs = strip.filter((tab) => paneOfStripId(tab).pane === pane).length;
		/** Shows the moving tab in its pane, and keeps a preview. */
		const prepareMove = () =>
		{
			if (page?.preview === true) page.keep?.();
			if (shownStripId(pane, pages) === id) return;
			if (pageId === null) pages[pane]?.openPaneTab?.();
			else pages[pane]?.activate(pageId);
		};
		const moveRows = MOVE_ROWS.flatMap((row): TabMenuRow[] =>
		{
			const move = rtl ? row.rtl : row.ltr;
			if (!moves.includes(move)) return [];
			return [
				{
					label: row.label,
					run: () =>
					{
						const main = side.panel;
						if (main === null) return;
						side.moveTab(
							pane,
							move,
							{
								mainStrip: flattenStrip(main.tabs, main.order, panelPages.current),
								prepare: prepareMove,
							},
						);
					},
				},
			];
		});
		return {
			label,
			closeRows: [
				...(close === undefined
					? []
					: [
							{
								label: "Close tab",
								run: close,
							},
						]),
				...closeMany("others", "Close other tabs"),
				...closeMany("toRight", rtl ? "Close tabs to the left" : "Close tabs to the right"),
				...closeMany("all", "Close all tabs"),
				...(page?.preview === true && page.keep !== undefined
					? [
							{
								label: "Keep open",
								run: page.keep,
							},
						]
					: []),
			],
			onRename:
				page?.rename === undefined
					? undefined
					: () =>
						{
							startRename(id);
						},
			pageItems: page?.menuItems ?? null,
			stepRows: stepRows.some(({run}) => run !== undefined) ? stepRows : [],
			moveLabel: movingTabs > 1 ? `Move ${movingTabs} tabs to` : "Move to",
			moveRows,
			renaming: page?.rename !== undefined && renaming?.id === id,
			onOpenChange: (open) =>
			{
				if (open)
				{
					openMenu.current = id;
					// A touch held on a tab opens its menu, so the press is no drag.
					drag.cancel();
				}
				setMenuId(open ? id : null);
			},
			onClosed: () =>
			{
				openMenu.current = null;
				sayMoved();
			},
		};
	};
	// Hands focus to the strip's shown tab once the render that selected it lands (upstream `KN`'s rAF hand-off),
	// unless leaving a page with unsaved edits opened its confirm.
	const focusShownTab = (afterFocus?: () => void) =>
	{
		requestAnimationFrame(() =>
		{
			const doc = stripRef.current?.ownerDocument;
			if (doc?.querySelector("[role=alertdialog]") != null) return;
			stripRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus(
				{
					preventScroll: true,
				},
			);
			afterFocus?.();
		});
	};
	/** Enter and Escape go on to the shown tab, whichever tab was renamed, and from there into its page if that takes focus. */
	const endRenameByKey = () =>
	{
		setRenaming(null);
		focusShownTab(tabOf(shownId).reselect);
	};
	// Upstream's vertical tab bar keys: arrows, Home and End walk the tabs; Delete or Backspace closes the focused one.
	// ⌃⇧←/→ moves it one place, and Enter or Space on the shown tab goes to its page if that takes focus, else opens its
	// menu. macOS sends no `contextmenu` for the menu keys, so they open it here.
	const onTabKeyDown = (event: KeyboardEvent<HTMLDivElement>, index: number, menu: TabMenu) =>
	{
		const id = strip[index];
		if (id === undefined) return;
		const tab = tabOf(id);
		if (event.ctrlKey && event.shiftKey && (event.key === "ArrowLeft" || event.key === "ArrowRight"))
		{
			event.preventDefault();
			const towardStart = (event.key === "ArrowLeft") === (inlineEndSide() === "right");
			const move = stepOf(id, towardStart ? -1 : 1);
			if (move !== undefined) moveStep(move);
			return;
		}
		if (event.ctrlKey || event.metaKey || event.altKey) return;
		const menuKey = event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey);
		const pressesShown = (event.key === "Enter" || event.key === " ") && id === shownId;
		if (pressesShown && tab.reselect !== undefined)
		{
			event.preventDefault();
			if (!event.repeat) tab.reselect();
			return;
		}
		if (hasMenu(menu) && ((isMac && menuKey) || pressesShown))
		{
			event.preventDefault();
			if (!event.repeat) openTabMenu(event.currentTarget);
			return;
		}
		const target = TAB_KEY_STEPS[event.key]?.(index, strip.length);
		if (target !== undefined)
		{
			event.preventDefault();
			const next = strip[target];
			if (next !== undefined) tabOf(next).select();
		}
		else if (event.key === "Enter" || event.key === " ")
		{
			event.preventDefault();
			tab.select();
		}
		else if (event.key === "Delete" || event.key === "Backspace")
		{
			event.preventDefault();
			if (event.repeat || tab.close === undefined) return;
			tab.close();
		}
		else return;
		focusShownTab();
	};
	return (
		<div
			data-side-panel-strip={tile === "launcher" ? "" : panel.active}
			className="z-[1] flex items-center flex-1 min-w-0 -my-0.5"
		>
			<div
				ref={stripRef}
				data-view-tab-bar=""
				className="@container/tabs-row flex min-w-0 flex-1 items-center gap-1 select-none [[data-tab-drop]_&]:rounded-[var(--upstream-radius)] [[data-tab-drop]_&]:bg-fill-ghost-hover"
			>
				<div
					ref={listRef}
					role="tablist"
					aria-label="Side panel tabs"
					className={`relative flex min-w-0 items-center gap-1 overflow-hidden empty:hidden ${renaming === null ? "touch-none" : ""} ${leadFitClass(strip.length)}`}
				>
					{strip.map((id, index) =>
					{
						const tab = tabOf(id);
						const {label, icon, page, close} = tab;
						const menu = menuOf(id);
						const rename = page?.rename;
						const editing = rename !== undefined && renaming?.id === id;
						const ownName = page?.name ?? "";
						const showsClose = close !== undefined && !editing;
						const hints = [
							...(close === undefined ? [] : [hintId]),
							...(menu.stepRows.length === 0 ? [] : [`${hintId}-move`]),
						];
						const selected = shownId === id;
						// Pressing the shown tab opens its menu, unless the press goes to its page, so only that tab says it has one.
						const opensMenu = selected && tab.reselect === undefined && hasMenu(menu);
						const tabHidden = hidden.includes(id);
						const share = stretch.get(id);
						const minWidth = editing ? renaming.width + (share?.px ?? 0) : share?.minWidth;
						const tabElement = (
							<div
								role="tab"
								tabIndex={selected ? 0 : -1}
								aria-selected={selected}
								aria-posinset={index + 1}
								aria-setsize={strip.length}
								aria-describedby={hints.length === 0 ? undefined : hints.join(" ")}
								aria-haspopup={opensMenu ? "menu" : undefined}
								aria-expanded={opensMenu ? menuId === id : undefined}
								onPointerDown={(event) =>
								{
									pointerType.current = event.pointerType;
									if (!editing) drag.start(id, event);
								}}
								onMouseDown={(event) =>
								{
									// The second press of a double-click finds the tab shown by the first.
									if (event.detail >= 2) return;
									const renames =
										rename !== undefined && !editing && selected && pointerType.current !== "touch";
									renamesOnDoubleClick.current = renames ? id : null;
								}}
								onClick={(event) =>
								{
									if (drag.endsDrag(event)) return;
									const {nativeEvent} = event;
									const tapped = "pointerType" in nativeEvent && nativeEvent.pointerType === "touch";
									if (opensMenu && tapped) openTabMenu(event.currentTarget);
									else tab.select();
								}}
								onDoubleClick={() =>
								{
									if (renamesOnDoubleClick.current !== id || page?.preview === true)
									{
										page?.keep?.();
										return;
									}
									// The clicks focus the terminal in the next frame, which would blur a field opened before it.
									requestAnimationFrame(() =>
									{
										startRename(id);
									});
								}}
								onKeyDown={(event) =>
								{
									onTabKeyDown(event, index, menu);
								}}
								className={`${TAB_CLASS} ${showsClose ? "pe-7.25" : "pe-2.5"} ${page?.preview === true ? "italic" : ""}`}
							>
								{icon !== undefined && (
									<span data-vtb-lead="" className="flex shrink-0">
										{icon}
									</span>
								)}
								{editing ? (
									<InlineRenameInput
										bare
										commitOnUnmount
										value={ownName}
										ariaLabel={RENAME_LABEL}
										onCommit={(name, settledBy) =>
										{
											if (name.trim() !== ownName) rename(name);
											if (settledBy === "key") endRenameByKey();
											// Focus is already where the person put it.
											else setRenaming(null);
										}}
										onCancel={endRenameByKey}
									/>
								) : (
									<span data-vtb-label="true" className="min-w-0 max-w-31 truncate">
										{label}
										{page?.preview === true && <span className="sr-only">, preview</span>}
										{page?.status !== undefined && <span className="sr-only">, {page.status}</span>}
									</span>
								)}
							</div>
						);
						return (
							<StripTabBox
								key={id}
								menu={menu}
								role="presentation"
								data-vtb-id={id}
								data-selected={selected ? "true" : undefined}
								data-vtb-editing={editing ? "" : undefined}
								data-cds-rename-box={editing ? "" : undefined}
								data-vtb-hidden={tabHidden ? "" : undefined}
								data-vtb-fixed={isFixed(id) ? "" : undefined}
								data-vtb-stretch={share?.px}
								style={
									minWidth === undefined
										? undefined
										:
											{
												minWidth,
											}
								}
								className={`group/tab relative flex min-w-0 shrink-0 items-center rounded-[var(--upstream-radius)] data-dragging:z-[1] data-dragging:shadow-sm hover:[--vtb-x:1] has-[:focus-visible]:[--vtb-x:1] ${editing ? "" : "has-[:focus-visible]:shadow-focus"} ${tabHidden ? "invisible" : ""}`}
							>
								{page === null ? (
									tabElement
								) : (
									<Tooltip
										content={label}
										detail={page.detail}
										side="bottom"
										className="flex min-w-0 grow"
									>
										{tabElement}
									</Tooltip>
								)}
								{showsClose && (
									<button
										type="button"
										tabIndex={-1}
										aria-hidden="true"
										aria-label={`Close ${label}`}
										onMouseDown={keepFocusOnPress}
										onClick={close}
										className={selected ? TAB_CLOSE_CLASS : UNSELECTED_TAB_CLOSE_CLASS}
									>
										<Icon name="X" size="sm" />
									</button>
								)}
							</StripTabBox>
						);
					})}
					{slack > 0 && (
						<span
							data-vtb-end-slack=""
							aria-hidden="true"
							className="shrink-0"
							style={
							{
								width: slack,
							}}
						/>
					)}
				</div>
				{overflowed.length > 0 && (
					<span data-vtb-overflow="" className="inline-flex shrink-0">
						<Menu>
							<Tooltip content={MORE_TABS_LABEL} side="bottom">
								<MenuTrigger aria-label={MORE_TABS_LABEL} className={PANE_HEADER_ICON_BUTTON_CLASS}>
									<Icon name="CaretDown" size="auto" />
								</MenuTrigger>
							</Tooltip>
							<MenuContent side="bottom" align="end">
								{overflowed.map((id) =>
								{
									const tab = tabOf(id);
									const {close} = tab;
									return (
										<MenuItem
											key={id}
											icon={tab.icon}
											aria-describedby={close === undefined ? undefined : hintId}
											onSelect={() =>
											{
												pickHidden(id);
											}}
											onKeyDown={(event) =>
											{
												if (event.ctrlKey || event.metaKey || event.altKey) return;
												if (event.key !== "Delete" && event.key !== "Backspace") return;
												event.preventDefault();
												event.stopPropagation();
												if (!event.repeat) close?.();
											}}
											trailing={
												close === undefined ? undefined : (
													<span
														aria-hidden="true"
														title="Close tab"
														onClick={(event) =>
														{
															event.stopPropagation();
															close();
														}}
														className="grid size-5 shrink-0 cursor-pointer place-items-center rounded-sm text-muted hover:bg-fill-ghost-hover hover:text-primary"
													>
														<X aria-hidden="true" className="size-3" />
													</span>
												)
											}
										>
											{tab.label}
										</MenuItem>
									);
								})}
							</MenuContent>
						</Menu>
					</span>
				)}
				<span id={hintId} className="sr-only">
					{CLOSE_HINT}
				</span>
				<span id={`${hintId}-move`} hidden>
					{MOVE_HINT}
				</span>
				<Menu open={addMenuOpen} onOpenChange={changeAddMenuOpen}>
					{/* Upstream's tab bar: at the cap the + stays "New tab" and a disabled-reason wrapper says why. */}
					<DisabledReason reason={capped ? "Every view is open" : null} side="bottom">
						<Tooltip content={NEW_TAB_LABEL} side="bottom" openWhen={() => !capped && !addMenuOpen}>
							<MenuTrigger
								aria-label={NEW_TAB_LABEL}
								disabled={capped}
								onContextMenu={(event) =>
								{
									event.preventDefault();
									changeAddMenuOpen(true);
								}}
								className={PANE_HEADER_ICON_BUTTON_CLASS}
							>
								<Icon name="Add" size="auto" />
							</MenuTrigger>
						</Tooltip>
					</DisabledReason>
					<MenuContent
						side="bottom"
						align="start"
						sideOffset={6}
						{...(addMenuAnchor === undefined
							? {}
							:
								{
									anchor: addMenuAnchor,
								})}
						popupProps={
						{
							...SUPPRESS_NATIVE_MENU_POPUP_PROPS,
							"aria-label": NEW_TAB_LABEL,
						}}
					>
						{offered.map((item) => (
							<AddMenuItem
								key={item.kind}
								label={item.label}
								icon={item.icon}
								shortcut={item.shortcut}
								onSelect={() =>
								{
									pickOffered(item.kind);
								}}
							/>
						))}
						{offered.length > 0 && offersSideChat && <MenuSeparator />}
						{offersSideChat && (
							<AddMenuItem
								label="Side chat"
								icon={ICON_GLYPHS.Chats}
								shortcut="toggle_side_chat"
								onSelect={onOpenSideChat}
							/>
						)}
						{creates.map(({kind, label, disabled, run}) => (
							<MenuItem
								key={`create-${kind}`}
								icon={paneIcon(kind)}
								disabled={disabled}
								onSelect={() =>
								{
									side.selectTab(kind);
									run();
								}}
							>
								{label}
							</MenuItem>
						))}
					</MenuContent>
				</Menu>
			</div>
		</div>
	);
}

/**
 * A pane tab's body, framed the way the host frames a pane; a custom-header pane keeps its header without the
 * tile controls. It carries the pane's `data-pane-kind`, so focus inside it counts as focus in that pane (⌃` closes a
 * focused Terminal tab). A pane that publishes pages keeps its body here, not displayed, behind another tab. A hidden
 * panel's front pane stays displayed in its parked tile, so its scrollers keep their place.
 */
function SidePanelTabBody({
	kind,
	definition,
	front,
	panelHidden,
	register,
}: {
	kind: PaneId;
	definition: PaneDefinition;
	/** Whether the pane is its strip's shown tab. */
	front: boolean;
	panelHidden: boolean;
	register: PanePagesApi["register"];
})
{
	const pagesApi = useMemo<PanePagesApi>(
		() => (
		{
			register,
			shown: front && !panelHidden,
			panelHidden,
		}),
		[register, front, panelHidden],
	);
	const body = (
		<PanePagesContext value={pagesApi}>
			<PaneCrashBoundary resetKey={`${kind}:${definition.resetKey ?? ""}`}>
				{definition.render(
					{
						moveHandle: null,
						controls: null,
					},
				)}
			</PaneCrashBoundary>
		</PanePagesContext>
	);
	if (definition.header === "custom")
		return (
			<div
				role="tabpanel"
				hidden={!front}
				aria-label={definition.title}
				data-pane-kind={kind}
				className="flex min-h-0 flex-1 flex-col"
			>
				{body}
			</div>
		);
	return (
		<div
			role="tabpanel"
			hidden={!front}
			aria-label={definition.title}
			data-pane-kind={kind}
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
	);
}

/** Upstream bcb2865eb1's side panel tile: the tab strip in the header row, then the shown tab's pane. */
function SidePanelTile({
	chrome,
	panelPages,
	facts,
	actions,
}: {
	chrome: PaneChrome;
	panelPages: PanelPages;
	facts: SidePanelFacts;
	actions: LauncherActions;
})
{
	const side = useSidePanel();
	const definitions = usePaneDefinitions();
	const [pages, setPages] = useState<StripPages>({});
	const register = useCallback(
		(kind: PaneId, published: PublishedPages | null) =>
		{
			const withPublished = (previous: StripPages): StripPages =>
			{
				const {[kind]: _replaced, ...rest} = previous;
				return published === null
					? rest
					:
						{
							...rest,
							[kind]: published,
						};
			};
			setPages(withPublished);
			panelPages.current = withPublished(panelPages.current);
		},
		[panelPages],
	);
	const tile = useContext(SidePanelTileContext);
	const blankMenuRef = useRef<BlankMenuHandle>(null);
	const panelHidden = side.panel === null;
	const tabs = side.panel ?? side.parked;
	if (tabs === null) return null;
	const panel = stripIn(tabs, tile);
	const active = panel.active === "launcher" ? undefined : definitions.get(panel.active);
	return (
		<>
			{!panelHidden && (
				<PaneHeaderRow
					label="Side panel"
					title={
						<SidePanelStrip
							tile={tile}
							panel={panel}
							pages={pages}
							panelPages={panelPages}
							facts={facts}
							actions={actions}
							blankMenuRef={blankMenuRef}
						/>
					}
					blankMenuRef={blankMenuRef}
					actions={
						<>
							{active?.headerActions}
							{pages[panel.active]?.headerActions}
							{chrome.controls}
							{side.toggleTile === tile && <SidePanelToggle />}
						</>
					}
					moveHandle={chrome.moveHandle}
				/>
			)}
			{panel.active === "launcher" ? (
				<div data-pane-body className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-b-[inherit]">
					<div className="flex h-full flex-col">
						<SidePanelLauncher facts={facts} actions={actions} />
					</div>
				</div>
			) : (
				<UnderTabStripContext value={true}>
					{panel.tabs.map((kind) =>
					{
						const definition = definitions.get(kind);
						const front = kind === panel.active;
						if (definition === undefined || !(front || definition.publishesPages === true)) return null;
						return (
							<SidePanelTabBody
								key={kind}
								kind={kind}
								definition={definition}
								front={front}
								panelHidden={panelHidden}
								register={register}
							/>
						);
					})}
				</UnderTabStripContext>
			)}
		</>
	);
}

/**
 * Registers the `launcher` pane kind, the side panel's empty state, while the
 * trail is mounted. The actions are read at pick time, so a parent's fresh
 * callbacks don't re-register the pane on every render.
 */
function useRegisterSidePanelLauncher(facts: SidePanelFacts, actions: LauncherActions): void
{
	const latest = useRef(actions);
	const panelPages = useRef<StripPages>({});
	useLayoutEffect(() =>
	{
		latest.current = actions;
	});
	const factsKey = JSON.stringify(facts);
	const hasSideChat = actions.onOpenSideChat !== undefined;
	const hasExpandChat = actions.onExpandChat !== undefined;
	useEffect(() =>
	{
		const stableFacts = SidePanelFactsSchema.parse(JSON.parse(factsKey));
		const stableActions: LauncherActions =
		{
			onOpenSideChat: hasSideChat ? () => latest.current.onOpenSideChat?.() : undefined,
			onExpandChat: hasExpandChat ? () => latest.current.onExpandChat?.() : undefined,
		};
		return registerPane(
			"launcher",
			{
				title: "Side panel",
				header: "custom",
				render: (chrome) => (
					<SidePanelTile
						chrome={chrome}
						panelPages={panelPages}
						facts={stableFacts}
						actions={stableActions}
					/>
				),
			},
		);
	}, [factsKey, hasSideChat, hasExpandChat]);
}

/**
 * Upstream's `side-panel-toggle` (`dw`, unlit so it reports `aria-expanded`): `aria-expanded` and the click cover
 * the whole panel (upstream `toggleSidePanel`), which it hides keeping its tabs and shows again, empty
 * when it had none. Its glyph is the sidebar on the end side (`wt("end")`: SidebarRight;
 * local has no RTL). While the panel is open the toggle sits in the panel's own titlebar with `data-shuts-side-panel`,
 * so the session trail drops it.
 */
function SidePanelToggle({inTrail = false}: {inTrail?: boolean})
{
	const side = useSidePanel();
	const expanded = side.panel !== null;
	if (inTrail && expanded) return null;
	const button = (
		<Tooltip content="Side panel" side="bottom">
			<CdsButton
				variant="ghost"
				iconOnly
				icon={<Icon name="SidebarRight" size="auto" />}
				aria-label="Side panel"
				aria-expanded={expanded}
				data-testid="side-panel-toggle"
				data-side-panel-toggle=""
				data-shuts-side-panel={expanded ? "" : undefined}
				onClick={(event) =>
				{
					const doc = event.currentTarget.ownerDocument;
					side.toggle();
					// The pressed toggle unmounts as its twin mounts; hand focus over like upstream's `KN`.
					requestAnimationFrame(() =>
					{
						if (doc.activeElement !== null && doc.activeElement !== doc.body) return;
						doc.querySelector<HTMLElement>("[data-side-panel-toggle]")?.focus(
							{
								preventScroll: true,
							},
						);
					});
				}}
			/>
		</Tooltip>
	);
	return inTrail ? <div className="flex shrink-0 gap-1">{button}</div> : button;
}

/**
 * The titlebar trail's pane controls, upstream bcb2865eb1's set: the Activity
 * panel (rail) toggle, then the Side panel toggle whose launcher lists every
 * pane the session offers. Nothing here folds; only the title shrinks.
 */
export function SessionPaneControls({
	facts,
	railAvailable = false,
	onOpenSideChat,
	onExpandChat,
}: {
	facts: SidePanelFacts;
	/** The session page supplies a rail, so its toggle leads the trail. */
	railAvailable?: boolean;
	/** Offered as the launcher's Side chat row. */
	onOpenSideChat?: () => void;
	/** Hides the header and footer; offered as the launcher's Expand chat row. */
	onExpandChat?: () => void;
})
{
	useRegisterSidePanelLauncher(
		facts,
		{
			onOpenSideChat,
			onExpandChat,
		},
	);
	return (
		<>
			{railAvailable && <SessionRailToggle />}
			<SidePanelToggle inTrail />
		</>
	);
}
