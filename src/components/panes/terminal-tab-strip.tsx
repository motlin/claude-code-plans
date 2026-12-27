import {ChevronDown, X} from "lucide-react";
import {type KeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState} from "react";

import {CLAUDE_TAB_ID, type ShellTab, terminalTabLabel} from "../../lib/terminal-tabs";
import {InlineRenameInput} from "../inline-rename-input";
import {CDS_BUTTON_DISABLED, CDS_ICON_ONLY_DISABLED} from "../ui/cds-button-disabled";
import {ContextMenu, ContextMenuTrigger, Menu, MenuContent, MenuItem, MenuTrigger} from "../ui/menu";
import {SUPPRESS_NATIVE_MENU_POPUP_PROPS} from "../../lib/native-context-menu";
import {keepFocusOnPress} from "./keep-focus-on-press";

const TAB_CLASS =
	"flex h-6 shrink-0 cursor-pointer items-center rounded-r5 px-1.5 text-body whitespace-nowrap outline-none hide-focus-ring focus-visible:outline-hidden focus-visible:shadow-focus aria-selected:bg-fill-control aria-selected:text-primary text-secondary hover:text-primary";

/* Local-only, so it borrows upstream's icon-only cds Button disabled look for consistency. */
export const GHOST_ICON_BUTTON = `flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-r5 text-secondary transition-colors hover:bg-fill-ghost-hover hover:text-primary ${CDS_BUTTON_DISABLED} ${CDS_ICON_ONLY_DISABLED}`;

const SHELL_TAB_HINT_ID = "terminal-tab-hint";

export interface TerminalTabActions
{
	rename: (id: string, title: string) => void;
	close: (id: string) => void;
	closeOthers: (id: string) => void;
	move: (id: string, delta: number) => void;
}

/** A terminal tab's close rows; Claude is never closed itself. */
function TerminalCloseItems({id, tabs, actions}: {id: string; tabs: readonly ShellTab[]; actions: TerminalTabActions})
{
	return (
		<>
			{id !== CLAUDE_TAB_ID && (
				<MenuItem
					onSelect={() =>
					{
						actions.close(id);
					}}
				>
					Close terminal
				</MenuItem>
			)}
			<MenuItem
				disabled={tabs.every((tab) => tab.id === id)}
				onSelect={() =>
				{
					actions.closeOthers(id);
				}}
			>
				Close other terminals
			</MenuItem>
		</>
	);
}

/**
 * The Terminal pane's tab strip in its own tile (in the side panel the pane publishes its tabs instead): Claude pinned first (not closable, not
 * movable) and the Shell tabs after it. Every tab has upstream's menu on
 * right-click (Rename terminal / Close terminal / Close other terminals, only
 * the last on Claude). Double-clicking the selected Shell tab renames it.
 * Delete or Backspace closes the focused Shell tab and
 * Control+Shift+Left/Right moves it. When the tabs overflow the strip,
 * "More terminals" lists them all.
 */
export function TerminalTabStrip({
	showClaude,
	tabs,
	active,
	actions,
	onActivate,
}: {
	showClaude: boolean;
	tabs: readonly ShellTab[];
	active: string | null;
	actions: TerminalTabActions;
	/** A tab was chosen by pointer or menu, or a rename ended by key: move focus into its terminal. */
	onActivate: (id: string) => void;
})
{
	const listRef = useRef<HTMLDivElement>(null);
	const [overflowing, setOverflowing] = useState(false);
	/** The tab being renamed, and its width beforehand: the field keeps at least that much. */
	const [renaming, setRenaming] = useState<
	{
		id: string;
		width: number;
	} | null>(null);
	const refocus = useRef<string | null>(null);
	const afterMenuClose = useRef<(() => void) | null>(null);
	// Like useRenameAfterMenuClose: the closing menu must not hand focus back (to the terminal, say) once the rename
	// input has taken it. Base UI may ask after the close completed, so this lasts until a menu next opens.
	const keepFocus = useRef(false);
	const pointerType = useRef("");
	/** The tab a double-click would rename: a Shell tab already selected when a press other than a touch began on it. */
	const renamesOnDoubleClick = useRef<string | null>(null);
	const tabCount = tabs.length + (showClaude ? 1 : 0);

	const tabElement = (id: string) => listRef.current?.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(id)}"]`);

	useLayoutEffect(() =>
	{
		const list = listRef.current;
		if (!list) return undefined;
		const measure = () =>
		{
			setOverflowing(list.scrollWidth > list.clientWidth);
		};
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(list);
		return () =>
		{
			observer.disconnect();
		};
	}, [tabCount]);

	useEffect(() =>
	{
		const id = refocus.current;
		if (id === null) return;
		refocus.current = null;
		tabElement(id)?.focus();
	});

	const startRename = (id: string) =>
	{
		const tab = tabElement(id);
		// The tab can close while its menu does.
		if (tab)
			setRenaming(
				{
					id,
					width: tab.offsetWidth,
				},
			);
	};

	/** Enter and Escape go on to the selected tab's terminal, whichever tab was renamed. */
	const endRenameByKey = () =>
	{
		setRenaming(null);
		if (active !== null) onActivate(active);
	};

	const onMenuOpenChangeComplete = (open: boolean) =>
	{
		if (open)
		{
			keepFocus.current = false;
			return;
		}
		const action = afterMenuClose.current;
		afterMenuClose.current = null;
		action?.();
	};

	const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, id: string) =>
	{
		if (id === CLAUDE_TAB_ID) return;
		const plain = !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
		if (plain && (event.key === "Delete" || event.key === "Backspace"))
		{
			event.preventDefault();
			actions.close(id);
			return;
		}
		const moveChord = event.ctrlKey && event.shiftKey && !event.metaKey && !event.altKey;
		if (moveChord && (event.key === "ArrowLeft" || event.key === "ArrowRight"))
		{
			event.preventDefault();
			event.stopPropagation();
			refocus.current = id;
			actions.move(id, event.key === "ArrowLeft" ? -1 : 1);
		}
	};

	const tabButton = (id: string, title: string, shell: boolean) => (
		<button
			type="button"
			role="tab"
			data-tab-id={id}
			aria-selected={active === id}
			aria-controls={`terminal-pane-${id}`}
			aria-describedby={shell ? SHELL_TAB_HINT_ID : undefined}
			onPointerDown={(event) =>
			{
				pointerType.current = event.pointerType;
			}}
			onMouseDown={(event) =>
			{
				// The second press of a double-click finds the tab selected by the first.
				if (event.detail >= 2) return;
				const renames = shell && active === id && pointerType.current !== "touch";
				renamesOnDoubleClick.current = renames ? id : null;
			}}
			onClick={() =>
			{
				onActivate(id);
			}}
			onDoubleClick={() =>
			{
				if (renamesOnDoubleClick.current !== id) return;
				// The clicks focus the terminal in the next frame, which would blur a field opened before it.
				requestAnimationFrame(() =>
				{
					startRename(id);
				});
			}}
			onKeyDown={(event) =>
			{
				onTabKeyDown(event, id);
			}}
			className={TAB_CLASS}
		>
			{title}
		</button>
	);

	const menuFor = (id: string, trigger: ReactNode, items: ReactNode) => (
		<ContextMenu
			key={id}
			disabled={items === null || renaming?.id === id}
			onOpenChangeComplete={onMenuOpenChangeComplete}
		>
			<ContextMenuTrigger className="flex shrink-0 items-center">{trigger}</ContextMenuTrigger>
			<MenuContent finalFocus={() => !keepFocus.current} popupProps={SUPPRESS_NATIVE_MENU_POPUP_PROPS}>
				{items}
			</MenuContent>
		</ContextMenu>
	);

	return (
		<>
			<div
				ref={listRef}
				role="tablist"
				aria-label="Terminals"
				className="flex min-w-0 items-center gap-0.5 overflow-hidden"
			>
				{showClaude &&
					menuFor(
						CLAUDE_TAB_ID,
						tabButton(CLAUDE_TAB_ID, "Claude", false),
						tabs.length > 0 ? (
							<TerminalCloseItems id={CLAUDE_TAB_ID} tabs={tabs} actions={actions} />
						) : null,
					)}
				{tabs.map((tab) =>
					menuFor(
						tab.id,
						renaming?.id === tab.id ? (
							<span
								data-vtb-id={tab.id}
								data-vtb-editing=""
								data-cds-rename-box=""
								className={active === tab.id ? `${TAB_CLASS} bg-fill-control` : TAB_CLASS}
								style={
								{
									minWidth: renaming.width,
								}}
							>
								<InlineRenameInput
									bare
									commitOnUnmount
									value={tab.name ?? ""}
									ariaLabel="Rename terminal"
									onCommit={(title, settledBy) =>
									{
										if (title.trim() !== (tab.name ?? "")) actions.rename(tab.id, title);
										if (settledBy === "key") endRenameByKey();
										// Focus is already where the person put it.
										else setRenaming(null);
									}}
									onCancel={endRenameByKey}
								/>
							</span>
						) : (
							<>
								{tabButton(tab.id, terminalTabLabel(tab), true)}
								<button
									type="button"
									aria-label={`Close ${terminalTabLabel(tab)}`}
									disabled={tab.closing}
									onMouseDown={keepFocusOnPress}
									onClick={() =>
									{
										actions.close(tab.id);
									}}
									className={GHOST_ICON_BUTTON}
								>
									<X aria-hidden="true" className="size-3" />
								</button>
							</>
						),
						<>
							<MenuItem
								onSelect={() =>
								{
									keepFocus.current = true;
									afterMenuClose.current = () =>
									{
										startRename(tab.id);
									};
								}}
							>
								Rename terminal
							</MenuItem>
							<TerminalCloseItems id={tab.id} tabs={tabs} actions={actions} />
						</>,
					),
				)}
			</div>
			<span id={SHELL_TAB_HINT_ID} hidden>
				Press Delete or Backspace to close the terminal. Press Control+Shift+Left Arrow or Right Arrow to move
				the terminal.
			</span>
			{overflowing && (
				<Menu>
					<MenuTrigger aria-label="More terminals" title="More terminals" className={GHOST_ICON_BUTTON}>
						<ChevronDown aria-hidden="true" className="size-4" />
					</MenuTrigger>
					<MenuContent popupProps={SUPPRESS_NATIVE_MENU_POPUP_PROPS}>
						{showClaude && (
							<MenuItem
								onSelect={() =>
								{
									onActivate(CLAUDE_TAB_ID);
								}}
							>
								Claude
							</MenuItem>
						)}
						{tabs.map((tab) => (
							<MenuItem
								key={tab.id}
								onSelect={() =>
								{
									onActivate(tab.id);
								}}
							>
								{terminalTabLabel(tab)}
							</MenuItem>
						))}
					</MenuContent>
				</Menu>
			)}
		</>
	);
}
