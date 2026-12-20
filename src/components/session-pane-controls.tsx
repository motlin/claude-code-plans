import {useEffect, useLayoutEffect, useRef, type ReactNode} from "react";

import {useShortcutKeys} from "../hooks/use-shortcut";
import {ICON_GLYPHS} from "../lib/icon-glyphs";
import type {ShortcutId} from "../lib/shortcuts/registry";
import {usePaneDefinitions, registerPane} from "./panes/pane-registry";
import {PANE_HEADER_ICON_BUTTON_CLASS} from "./panes/pane-classes";
import {usePaneHost} from "./panes/pane-host-context";
import {SessionRailToggle} from "./session-rail/session-rail-slot";
import {sidePanelItems, type SidePanelFacts, SidePanelFactsSchema, type SidePanelItem} from "./side-panel-items";
import {TITLEBAR_ICON_BUTTON_CLASS} from "./titlebar-classes";
import {Icon} from "./ui/icon";
import {COUNTER_CLASS} from "./ui/menu";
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

/**
 * Upstream's side panel empty state: a list of what the panel can show. Picking
 * a pane turns the launcher into it in place; Side chat and Expand chat close
 * the launcher first.
 */
function SidePanelLauncher({facts, actions}: {facts: SidePanelFacts; actions: LauncherActions})
{
	const host = usePaneHost();
	const definitions = usePaneDefinitions();
	const items = sidePanelItems(
		{
			registered: new Set(definitions.keys()),
			isOpen: host.isOpen,
			facts,
		},
	);
	const closeThen = (action: () => void) => () =>
	{
		host.closePane("launcher");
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
				host.replacePane("launcher", item.kind);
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
				headerTrailing: <SidePanelToggle />,
				render: () => <SidePanelLauncher facts={stableFacts} actions={stableActions} />,
			},
		);
	}, [factsKey, hasSideChat, hasExpandChat]);
}

/**
 * Upstream's `side-panel-toggle` (`dw`, unlit so it reports `aria-expanded`): opens the side panel on its
 * launcher, and closes it again. Its glyph is the sidebar on the end side (`wt("end")`: SidebarRight;
 * local has no RTL). While the panel is open the toggle sits in the panel's own titlebar with `data-shuts-side-panel`,
 * so the session trail drops it.
 */
function SidePanelToggle({inTrail = false}: {inTrail?: boolean})
{
	const host = usePaneHost();
	const expanded = host.isOpen("launcher");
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
					host.togglePane("launcher");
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
