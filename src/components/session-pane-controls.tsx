import {useEffect, useLayoutEffect, useRef, type ReactNode} from "react";
import {X} from "lucide-react";

import {useShortcutKeys} from "../hooks/use-shortcut";
import {ICON_GLYPHS} from "../lib/icon-glyphs";
import type {PaneKind} from "../lib/pane-layout";
import type {ShortcutId} from "../lib/shortcuts/registry";
import {stripTabs, type SidePanelTabs} from "../lib/side-panel-tabs";
import {type PaneChrome, type PaneDefinition, usePaneDefinitions, registerPane} from "./panes/pane-registry";
import {BOX_ROOM_SCROLL_CLASS, PANE_HEADER_ICON_BUTTON_CLASS} from "./panes/pane-classes";
import {PaneCrashBoundary} from "./panes/pane-crash-boundary";
import {PaneHeaderRow} from "./panes/pane-header-row";
import {usePaneHost, useSidePanel} from "./panes/pane-host-context";
import {SessionRailToggle} from "./session-rail/session-rail-slot";
import {sidePanelItems, type SidePanelFacts, SidePanelFactsSchema, type SidePanelItem} from "./side-panel-items";
import {TITLEBAR_ICON_BUTTON_CLASS} from "./titlebar-classes";
import {Icon} from "./ui/icon";
import {COUNTER_CLASS, Menu, MenuContent, MenuItem, MenuTrigger} from "./ui/menu";
import {Shortcut} from "./ui/shortcut";
import {Tooltip} from "./ui/tooltip";

const ROW_CLASS =
	"flex w-full cursor-pointer items-center gap-xs rounded-[var(--upstream-radius)] px-2 py-1.5 text-start text-body text-primary hover:bg-fill-ghost-hover focus-visible:outline-hidden focus-visible:shadow-focus";

interface LauncherActions
{
	/** Opens the side chat (⌘;), which docks as its own pane. */
	onOpenSideChat: (() => void) | undefined;
	/** Hides the header and footer, the local-only row View options used to hold. */
	onExpandChat: (() => void) | undefined;
}

function LauncherRow({
	label,
	icon,
	trailing,
	onSelect,
}: {
	label: string;
	icon?: SidePanelItem["icon"];
	trailing?: ReactNode;
	onSelect: () => void;
})
{
	const Glyph = icon;
	return (
		<li>
			<button type="button" onClick={onSelect} className={ROW_CLASS}>
				<span aria-hidden="true" className="flex size-4 shrink-0 items-center justify-center">
					{Glyph !== undefined && <Glyph className="size-4 shrink-0 text-primary" />}
				</span>
				<span className="min-w-0 flex-1 truncate">{label}</span>
				{trailing}
			</button>
		</li>
	);
}

function ShortcutHint({id}: {id: ShortcutId})
{
	const {keys} = useShortcutKeys(id);
	return <Shortcut keys={keys} variant="text" className="text-secondary" />;
}

/** The pane rows the session offers, upstream's `UP` item builder shared by the launcher tab and the + menu. */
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
 * Upstream's launcher tab body: a list of what the panel can show. Picking a
 * pane turns the launcher tab into it; Side chat and Expand chat close the
 * launcher tab first.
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
			trailing={
				item.badge === undefined ? (
					item.shortcut === undefined ? undefined : (
						<ShortcutHint id={item.shortcut} />
					)
				) : (
					<span data-cds="Counter" className={COUNTER_CLASS}>
						{item.badge}
					</span>
				)
			}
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
				trailing={<ShortcutHint id="toggle_side_chat" />}
				onSelect={closeThen(onOpenSideChat)}
			/>
		);
	// Upstream lists Side chat right after Changes and Files.
	const mainCount = items.filter((item) => item.kind === "changes" || item.kind === "files").length;
	return (
		<div className="flex flex-col gap-2 p-2">
			<ul aria-label="Side panel" className="flex flex-col">
				{rows.slice(0, mainCount)}
				{sideChat}
				{rows.slice(mainCount)}
			</ul>
			{onExpandChat !== undefined && (
				<ul aria-label="Chat" className="flex flex-col border-t border-border pt-2">
					<LauncherRow
						label="Expand chat"
						trailing={<ShortcutHint id="expand_collapse_pane" />}
						onSelect={closeThen(onExpandChat)}
					/>
				</ul>
			)}
		</div>
	);
}

const LAUNCHER_TAB_LABEL = "Open a view";

const TAB_CLASS =
	"flex h-[var(--cds-h-control)] min-w-0 max-w-40 cursor-pointer items-center gap-1 rounded-[var(--upstream-radius)] px-1.5 text-body text-secondary hover:bg-fill-ghost-hover aria-selected:bg-fill-ghost-hover aria-selected:text-primary focus-visible:outline-hidden focus-visible:shadow-focus";

/**
 * Upstream c3afa59a6's side panel strip: a tab per pane, the closable launcher tab ("Open a view", Globe) last,
 * then the + button whose menu (`vS`) lists the panes and Side chat not yet open ("Every view is open" at the cap).
 */
function SidePanelStrip({
	panel,
	facts,
	actions,
}: {
	panel: SidePanelTabs;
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
	const capped = closed.length === 0 && !offersSideChat;
	const addLabel = capped ? "Every view is open" : LAUNCHER_TAB_LABEL;
	return (
		<div className="flex min-w-0 flex-1 items-center gap-1">
			<div
				role="tablist"
				aria-label="Side panel tabs"
				className="flex min-w-0 items-center gap-1 overflow-hidden"
			>
				{stripTabs(panel).map((tab) =>
				{
					const label = tab === "launcher" ? LAUNCHER_TAB_LABEL : (definitions.get(tab)?.title ?? tab);
					const Glyph = tab === "launcher" ? ICON_GLYPHS.Globe : icons.get(tab);
					return (
						<span
							key={tab}
							role="presentation"
							data-side-panel-tab={tab}
							className="flex min-w-0 items-center"
						>
							<button
								type="button"
								role="tab"
								aria-selected={panel.active === tab}
								onClick={() =>
								{
									side.selectTab(tab);
								}}
								className={TAB_CLASS}
							>
								{Glyph !== undefined && <Glyph aria-hidden="true" className="size-4 shrink-0" />}
								<span className="min-w-0 truncate">{label}</span>
							</button>
							<button
								type="button"
								aria-label={`Close ${label}`}
								onClick={() =>
								{
									side.closeTab(tab);
								}}
								className={PANE_HEADER_ICON_BUTTON_CLASS}
							>
								<X aria-hidden="true" className="size-3.5" />
							</button>
						</span>
					);
				})}
			</div>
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
						"aria-label": LAUNCHER_TAB_LABEL,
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
				</MenuContent>
			</Menu>
		</div>
	);
}

/** The shown pane tab's body, framed the way the host frames a pane; a custom-header pane keeps its header without the tile controls. */
function SidePanelTabBody({kind, definition}: {kind: PaneKind; definition: PaneDefinition})
{
	const body = (
		<PaneCrashBoundary key={kind} resetKey={`${kind}:${definition.resetKey ?? ""}`}>
			{definition.render(
				{
					moveHandle: null,
					controls: null,
				},
			)}
		</PaneCrashBoundary>
	);
	if (definition.header === "custom")
		return (
			<div role="tabpanel" aria-label={definition.title} className="flex min-h-0 flex-1 flex-col">
				{body}
			</div>
		);
	return (
		<div
			role="tabpanel"
			aria-label={definition.title}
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

/** Upstream bcb2865eb1's side panel tile: the tab strip in the header row, then the shown tab. */
function SidePanelTile({chrome, facts, actions}: {chrome: PaneChrome; facts: SidePanelFacts; actions: LauncherActions})
{
	const side = useSidePanel();
	const definitions = usePaneDefinitions();
	const panel = side.panel;
	if (panel === null) return null;
	const active = panel.active === "launcher" ? undefined : definitions.get(panel.active);
	return (
		<>
			<PaneHeaderRow
				label="Side panel"
				title={<SidePanelStrip panel={panel} facts={facts} actions={actions} />}
				actions={
					<>
						{active?.headerActions}
						{chrome.controls}
						<SidePanelToggle />
					</>
				}
				moveHandle={chrome.moveHandle}
			/>
			{panel.active === "launcher" ? (
				<div
					role="tabpanel"
					aria-label={LAUNCHER_TAB_LABEL}
					data-pane-body
					className="flex min-h-0 flex-1 flex-col overflow-y-auto"
				>
					<SidePanelLauncher facts={facts} actions={actions} />
				</div>
			) : (
				active !== undefined && <SidePanelTabBody kind={panel.active} definition={active} />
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
 * the whole panel (upstream `toggleSidePanel`), which it hides keeping its tabs and shows again, on a fresh
 * launcher tab when it had none. Its glyph is the sidebar on the end side (`wt("end")`: SidebarRight;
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
