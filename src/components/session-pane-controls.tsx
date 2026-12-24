import
{
	type ComponentProps,
	type KeyboardEvent,
	type ReactNode,
	useCallback,
	useEffect,
	useId,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import {X} from "lucide-react";

import {useShortcutKeys} from "../hooks/use-shortcut";
import {ICON_GLYPHS} from "../lib/icon-glyphs";
import {SUPPRESS_NATIVE_MENU_POPUP_PROPS} from "../lib/native-context-menu";
import type {PaneKind} from "../lib/pane-layout";
import type {ShortcutId} from "../lib/shortcuts/registry";
import {flattenStrip, overflowWindow, paneOfStripId, shownStripId, type SidePanelTabs} from "../lib/side-panel-tabs";
import {type PaneChrome, type PaneDefinition, usePaneDefinitions, registerPane} from "./panes/pane-registry";
import {BOX_ROOM_SCROLL_CLASS, PANE_HEADER_ICON_BUTTON_CLASS} from "./panes/pane-classes";
import {PaneCrashBoundary} from "./panes/pane-crash-boundary";
import {PaneHeaderRow} from "./panes/pane-header-row";
import {usePaneHost, useSidePanel} from "./panes/pane-host-context";
import {InlineRenameInput} from "./inline-rename-input";
import {PanePagesContext, type PanePagesApi, type PublishedPages} from "./panes/pane-pages-context";
import {UnderTabStripContext} from "./panes/under-tab-strip-context";
import {SessionRailToggle} from "./session-rail/session-rail-slot";
import {sidePanelItems, type SidePanelFacts, SidePanelFactsSchema, type SidePanelItem} from "./side-panel-items";
import {TITLEBAR_ICON_BUTTON_CLASS} from "./titlebar-classes";
import {CdsButton} from "./ui/button";
import {Icon} from "./ui/icon";
import {ContextMenu, ContextMenuTrigger, Menu, MenuContent, MenuItem, MenuTrigger} from "./ui/menu";
import {Separator} from "./ui/separator";
import {Shortcut} from "./ui/shortcut";
import {Tooltip} from "./ui/tooltip";
import {useRenameAfterMenuClose} from "./use-rename-after-menu-close";

interface LauncherActions
{
	/** Opens the side chat (⌘;), which docks as its own pane. */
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
			registered: new Set(definitions.keys()),
			isOpen: host.isOpen,
			facts,
		},
	);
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
				side.openTab(item.kind);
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

const ADD_VIEW_LABEL = "Open a view";

const TAB_CLASS =
	"flex grow h-[var(--cds-h-control)] min-w-0 max-w-40 cursor-pointer items-center gap-1 rounded-[var(--upstream-radius)] px-1.5 text-body text-secondary outline-none hover:bg-fill-ghost-hover aria-selected:bg-fill-ghost-hover aria-selected:text-primary";

const CLOSE_HINT = "Press Delete or Backspace to close the tab.";

const MOVE_HINT = "Press Control+Shift+Left Arrow or Right Arrow to move the tab.";

/** The pages the side panel's paged panes publish now, by pane. */
type StripPages = Partial<Record<PaneKind, PublishedPages>>;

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

/** Upstream's strip-wide rename wording, whatever the page is. */
const RENAME_LABEL = "Rename tab";

/** A page's right-click menu on its strip box: Rename, when the pane renames its tabs, then the page's own items. */
function StripPageMenuBox({
	menuItems,
	renaming,
	onRename,
	...box
}: ComponentProps<"div"> &
{
	menuItems: ReactNode;
	renaming: boolean;
	onRename: (() => void) | undefined;
})
{
	const rename = useRenameAfterMenuClose(() => onRename?.());
	return (
		<ContextMenu
			disabled={renaming || (menuItems === null && onRename === undefined)}
			onOpenChangeComplete={rename.onOpenChangeComplete}
		>
			<ContextMenuTrigger {...box} />
			<MenuContent finalFocus={rename.finalFocus} popupProps={SUPPRESS_NATIVE_MENU_POPUP_PROPS}>
				{onRename !== undefined && <MenuItem onSelect={rename.requestRename}>{RENAME_LABEL}</MenuItem>}
				{menuItems}
			</MenuContent>
		</ContextMenu>
	);
}

/** A strip tab's presentational box; a page's has its right-click menu. */
function StripTabBox({
	menu,
	...box
}: ComponentProps<"div"> &
{
	menu: Pick<ComponentProps<typeof StripPageMenuBox>, "menuItems" | "renaming" | "onRename"> | undefined;
})
{
	return menu === undefined ? <div {...box} /> : <StripPageMenuBox {...menu} {...box} />;
}

/**
 * Upstream c3afa59a6's side panel strip: a tab per pane (none while the panel is empty), a paged pane's own tabs
 * standing in for it, then the + button whose menu (`vS`) lists the panes and Side chat not yet open ("Every view is
 * open" at the cap).
 * Each tab is upstream's vertical tab bar pill: a presentational `[data-vtb-id]` box holding the `role=tab` and an
 * X kept out of the tab order and the accessibility tree, so the tablist owns only tabs; Delete or Backspace
 * closes from the keyboard (the side chat strip's shape). The outer element is upstream's frame wrapper, marked
 * `data-side-panel-strip`; the tab bar inside it is the `tabs-row` container `leadFitClass` measures against.
 */
function SidePanelStrip({
	panel,
	pages,
	facts,
	actions,
}: {
	panel: SidePanelTabs;
	pages: StripPages;
	facts: SidePanelFacts;
	actions: LauncherActions;
})
{
	const side = useSidePanel();
	const host = usePaneHost();
	const definitions = usePaneDefinitions();
	const items = usePanelItems(facts);
	const icons = new Map(items.map((item) => [item.kind, item.icon]));
	const closed = items.filter((item) => !host.isOpen(item.kind));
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
	const capped = closed.length === 0 && !offersSideChat && creates.length === 0;
	const addLabel = capped ? "Every view is open" : ADD_VIEW_LABEL;
	const hintId = useId();
	const stripRef = useRef<HTMLDivElement>(null);
	const listRef = useRef<HTMLDivElement>(null);
	const strip = flattenStrip(panel.tabs, pages);
	const shownId = shownStripId(panel.active, pages);
	const stripKey = strip.join("\0");
	const [renaming, setRenaming] = useState<string | null>(null);
	const paneIcon = (pane: PaneKind) =>
	{
		const Glyph = icons.get(pane);
		return Glyph === undefined ? undefined : <Glyph aria-hidden="true" className="size-4 shrink-0" />;
	};
	/** What a strip id shows and does: a pane's own tab, or a page of the pane that published it. */
	const tabOf = (id: string) =>
	{
		const {pane, page} = paneOfStripId(id);
		const paged = page === null ? undefined : pages[pane];
		const pageTab = paged?.tabs.find((tab) => tab.id === page);
		if (page === null || paged === undefined || pageTab === undefined)
		{
			return {
				label: definitions.get(pane)?.title ?? pane,
				icon: paneIcon(pane),
				select: () =>
				{
					side.selectTab(pane);
				},
				close: () =>
				{
					side.closeTab(pane);
				},
				page: null,
			};
		}
		const showPane = () =>
		{
			if (panel.active !== pane) side.selectTab(pane);
		};
		const pinned = pageTab.pinned === true;
		const {keep, rename} = paged;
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
						paged.close(page);
					},
			page:
			{
				detail: pageTab.detail,
				preview: pageTab.preview,
				menuItems: paged.renderTabMenuItems(page, showPane),
				move: pinned
					? undefined
					: (delta: -1 | 1) =>
						{
							paged.reorder(page, delta);
						},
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
	// Hands focus to the strip's shown tab once the render that selected it lands (upstream `KN`'s rAF hand-off),
	// unless leaving a page with unsaved edits opened its confirm.
	const focusShownTab = (onlyIfUnfocused = false) =>
	{
		requestAnimationFrame(() =>
		{
			const doc = stripRef.current?.ownerDocument;
			if (onlyIfUnfocused && doc?.activeElement !== doc?.body) return;
			if (doc?.querySelector("[role=alertdialog]") != null) return;
			stripRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus(
				{
					preventScroll: true,
				},
			);
		});
	};
	// Upstream's vertical tab bar keys: arrows, Home and End walk the tabs; Delete or Backspace closes the focused one.
	// ⌃⇧←/→ moves a page along its pane's own order.
	const onTabKeyDown = (event: KeyboardEvent<HTMLDivElement>, index: number) =>
	{
		const id = strip[index];
		if (id === undefined) return;
		const tab = tabOf(id);
		if (
			tab.page?.move !== undefined &&
			event.ctrlKey &&
			event.shiftKey &&
			(event.key === "ArrowLeft" || event.key === "ArrowRight")
		)
		{
			event.preventDefault();
			tab.page.move(event.key === "ArrowLeft" ? -1 : 1);
			return;
		}
		if (event.ctrlKey || event.metaKey || event.altKey) return;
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
		<div data-side-panel-strip="" className="z-[1] flex items-center flex-1 min-w-0 -my-0.5">
			<div
				ref={stripRef}
				data-view-tab-bar=""
				className="@container/tabs-row flex min-w-0 flex-1 items-center gap-1"
			>
				<div
					ref={listRef}
					role="tablist"
					aria-label="Side panel tabs"
					className={`relative flex min-w-0 items-center gap-1 overflow-hidden empty:hidden ${leadFitClass(strip.length)}`}
				>
					{strip.map((id, index) =>
					{
						const tab = tabOf(id);
						const {label, icon, page, close} = tab;
						const rename = page?.rename;
						const editing = rename !== undefined && renaming === id;
						const hints = [
							...(close === undefined ? [] : [hintId]),
							...(page?.move === undefined ? [] : [`${hintId}-move`]),
						];
						const endRename = () =>
						{
							setRenaming(null);
							// Enter and Escape leave focus nowhere; a click elsewhere, which commits too, keeps it.
							focusShownTab(true);
						};
						const selected = shownId === id;
						const tabHidden = hidden.includes(id);
						const share = stretch.get(id);
						const tabElement = (
							<div
								role="tab"
								tabIndex={selected ? 0 : -1}
								aria-selected={selected}
								aria-posinset={index + 1}
								aria-setsize={strip.length}
								aria-describedby={hints.length === 0 ? undefined : hints.join(" ")}
								onClick={tab.select}
								onDoubleClick={page?.keep}
								onKeyDown={(event) =>
								{
									onTabKeyDown(event, index);
								}}
								className={`${TAB_CLASS} ${page?.preview === true ? "italic" : ""}`}
							>
								{icon !== undefined && (
									<span data-vtb-lead="" className="flex shrink-0">
										{icon}
									</span>
								)}
								{editing ? (
									<InlineRenameInput
										value={label}
										ariaLabel={RENAME_LABEL}
										onCommit={(name) =>
										{
											rename(name);
											endRename();
										}}
										onCancel={endRename}
									/>
								) : (
									<span data-vtb-label="true" className="min-w-0 truncate">
										{label}
										{page?.preview === true && <span className="sr-only">, preview</span>}
									</span>
								)}
							</div>
						);
						return (
							<StripTabBox
								key={id}
								menu={
									page === null
										? undefined
										:
											{
												menuItems: page.menuItems,
												renaming: editing,
												onRename:
													rename === undefined
														? undefined
														: () =>
															{
																setRenaming(id);
															},
											}
								}
								role="presentation"
								data-vtb-id={id}
								data-selected={selected ? "true" : undefined}
								data-vtb-hidden={tabHidden ? "" : undefined}
								data-vtb-stretch={share?.px}
								style={
									share === undefined
										? undefined
										:
											{
												minWidth: share.minWidth,
											}
								}
								className={`group/tab flex min-w-0 shrink-0 items-center rounded-[var(--upstream-radius)] has-[:focus-visible]:shadow-focus ${tabHidden ? "invisible" : ""}`}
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
								{close !== undefined && !editing && (
									<button
										type="button"
										tabIndex={-1}
										aria-hidden="true"
										aria-label={`Close ${label}`}
										onClick={close}
										className={PANE_HEADER_ICON_BUTTON_CLASS}
									>
										<X aria-hidden="true" className="size-3.5" />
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
											onSelect={tab.select}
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
				<Menu>
					<Tooltip content={addLabel} side="bottom">
						<MenuTrigger aria-label={addLabel} disabled={capped} className={PANE_HEADER_ICON_BUTTON_CLASS}>
							<Icon name="Add" size="auto" />
						</MenuTrigger>
					</Tooltip>
					<MenuContent
						side="bottom"
						align="start"
						popupProps={
						{
							"aria-label": ADD_VIEW_LABEL,
						}}
					>
						{closed.map((item) =>
						{
							const Glyph = item.icon;
							return (
								<MenuItem
									key={item.kind}
									icon={<Glyph aria-hidden="true" className="size-4" />}
									onSelect={() =>
									{
										side.openTab(item.kind);
									}}
								>
									{item.label}
								</MenuItem>
							);
						})}
						{offersSideChat && (
							<MenuItem
								icon={<ICON_GLYPHS.Chats aria-hidden="true" className="size-4" />}
								onSelect={onOpenSideChat}
							>
								Side chat
							</MenuItem>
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
 * focused Terminal tab). A pane that publishes pages keeps its body here, not displayed, behind another tab.
 */
function SidePanelTabBody({
	kind,
	definition,
	shown,
	register,
}: {
	kind: PaneKind;
	definition: PaneDefinition;
	shown: boolean;
	register: PanePagesApi["register"];
})
{
	const pagesApi = useMemo<PanePagesApi>(
		() => (
		{
			register,
			shown,
		}),
		[register, shown],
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
				hidden={!shown}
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
			hidden={!shown}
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
function SidePanelTile({chrome, facts, actions}: {chrome: PaneChrome; facts: SidePanelFacts; actions: LauncherActions})
{
	const side = useSidePanel();
	const definitions = usePaneDefinitions();
	const [pages, setPages] = useState<StripPages>({});
	const register = useCallback((kind: PaneKind, published: PublishedPages | null) =>
	{
		setPages((previous) =>
		{
			const {[kind]: _replaced, ...rest} = previous;
			return published === null
				? rest
				:
					{
						...rest,
						[kind]: published,
					};
		});
	}, []);
	const panel = side.panel;
	if (panel === null) return null;
	const active = panel.active === "launcher" ? undefined : definitions.get(panel.active);
	return (
		<>
			<PaneHeaderRow
				label="Side panel"
				title={<SidePanelStrip panel={panel} pages={pages} facts={facts} actions={actions} />}
				actions={
					<>
						{active?.headerActions}
						{pages[panel.active]?.headerActions}
						{chrome.controls}
						<SidePanelToggle />
					</>
				}
				moveHandle={chrome.moveHandle}
			/>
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
						const shown = kind === panel.active;
						if (definition === undefined || !(shown || definition.publishesPages === true)) return null;
						return (
							<SidePanelTabBody
								key={kind}
								kind={kind}
								definition={definition}
								shown={shown}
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
				render: (chrome) => <SidePanelTile chrome={chrome} facts={stableFacts} actions={stableActions} />,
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
			<button
				type="button"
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
				className={inTrail ? TITLEBAR_ICON_BUTTON_CLASS : PANE_HEADER_ICON_BUTTON_CLASS}
			>
				<Icon name="SidebarRight" size="auto" />
			</button>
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
