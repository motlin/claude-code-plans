import {Popover as BasePopover} from "@base-ui/react/popover";
import
{
	type KeyboardEvent as ReactKeyboardEvent,
	type MouseEvent as ReactMouseEvent,
	type PointerEvent as ReactPointerEvent,
	type ReactNode,
	type RefObject,
	useEffect,
	useId,
	useRef,
	useState,
} from "react";

import type {PaneEdge} from "../../lib/pane-layout";
import {pageIsRtl} from "../../lib/page-direction";
import {ButtonGroup} from "../ui/button-group";
import {Icon, type IconName} from "../ui/icon";
import {PopoverContent, PopoverRoot, PopoverTrigger} from "../ui/popover";
import {Shortcut} from "../ui/shortcut";
import {Tooltip} from "../ui/tooltip";
import {PANE_HEADER_ICON_BUTTON_CLASS, PANE_HEADER_TEXT_BUTTON_CLASS} from "./pane-classes";

/** Upstream `Ot`: a non-mouse press held this long opens the popover. */
const PANE_LAYOUT_LONG_PRESS_MS = 500;
/** Upstream `K`: moving further than this on either axis cancels the long-press. */
const PANE_LAYOUT_LONG_PRESS_SLOP_PX = 10;

/** Upstream `J`: the Move to section's edges, in order. */
const EDGES: readonly PaneEdge[] = ["left", "right", "top", "bottom"];

/** Upstream `Nt`. */
const EDGE_LABELS: Readonly<Record<PaneEdge, string>> =
{
	left: "Move to left",
	right: "Move to right",
	top: "Move to top",
	bottom: "Move to bottom",
};

const EDGE_ICONS: Readonly<Record<PaneEdge, IconName>> =
{
	left: "PaneLeft",
	right: "PaneRight",
	top: "PaneTop",
	bottom: "PaneBottom",
};

/** Upstream `zt`'s popup, on the cds Popover surface (`padding:"xs"`). */
const POPUP_CLASS =
	"draggable-none max-w-[320px] max-h-[var(--available-height)] rounded-menu-comfortable bg-surface-popover shadow-panel text-body font-normal text-primary outline-none focus-visible:outline-hidden flex min-w-44 flex-col gap-xs p-xs";

/** Upstream `wt`'s row label (the cds Menu section header). */
const SECTION_LABEL_CLASS = "px-2 comfortable:px-2.5 py-1 text-footnote font-medium text-ink-muted";

/** Upstream `Ct`: a ghost icon-only cds Button with `pressedVariant:"selected"` (h-control square, cds radius). */
const LAYOUT_BUTTON_CLASS =
	"group/btn relative isolate inline-flex aspect-square size-[var(--cds-h-control)] shrink-0 cursor-pointer items-center justify-center rounded text-primary outline-none focus-visible:shadow-focus";

/** Upstream's squish span, which carries the button's hover and pressed fills. */
const LAYOUT_BUTTON_FILL_CLASS =
	"absolute inset-0 -z-[1] rounded-[inherit] btn-squish group-hover/btn:bg-fill-button-ghost-hover group-aria-pressed/btn:bg-fill-button-ghost-hover";

/** Upstream's cds Menu separator between the Move to section and the Expand row. */
const SEPARATOR_CLASS = "mx-2.5 my-1 h-px bg-border-line-muted";

/**
 * Upstream `Xn`, the Expand / Collapse menu row: 28px tall (local `--cds-h-control` is 2rem, so upstream's
 * `(h-control - leading-body) / 2` padding is spelled as its 4px).
 */
const LAYOUT_ROW_CLASS =
	"flex w-full items-center gap-xs px-2.5 py-1 rounded text-body font-normal font-control [--shortcut-cap-ink:var(--color-ink-muted)] select-none outline-none hover:bg-fill-ghost-selected focus-visible:bg-fill-ghost-selected focus-visible:shadow-focus";

const INACTIVE_ICON_CLASS = "text-secondary-control group-hover/btn:text-primary group-focus-visible/btn:text-primary";

type OpenReason = "click" | "keyboard";

/** How the open was triggered, for upstream `Kn`'s initial focus. */
type OpenInput = "keyboard" | "touch" | "mouse";

/** Upstream `_e`: a click or contextmenu the keyboard produced (Enter, Space, the ContextMenu key) carries no detail. */
function fromKeyboard(event: ReactMouseEvent): boolean
{
	return event.detail === 0;
}

/**
 * A contextmenu from the ContextMenu key or ⇧F10. Chrome fires contextmenu as a PointerEvent whose `detail` is 0 even
 * for a mouse right-click, so its `pointerType` (empty for the keyboard) decides; other engines fall back to `detail`.
 */
function contextMenuFromKeyboard(event: ReactMouseEvent): boolean
{
	const native = event.nativeEvent;
	if (typeof PointerEvent !== "undefined" && native instanceof PointerEvent) return native.pointerType === "";
	return fromKeyboard(event);
}

/** Upstream `ge`: under RTL the left and right arrows swap. */
function logicalKey(key: string, rtl: boolean): string
{
	if (!rtl) return key;
	if (key === "ArrowLeft") return "ArrowRight";
	if (key === "ArrowRight") return "ArrowLeft";
	return key;
}

/** Upstream `Tt`: arrows rove over the popup's enabled buttons without wrapping. */
function roveButtons(event: ReactKeyboardEvent<HTMLElement>, rtl: boolean): void
{
	const key = logicalKey(event.key, rtl);
	const step = key === "ArrowDown" || key === "ArrowRight" ? 1 : key === "ArrowUp" || key === "ArrowLeft" ? -1 : 0;
	if (step === 0) return;
	const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
	const current = event.target instanceof Element ? event.target.closest("button") : null;
	const index = current === null ? -1 : buttons.indexOf(current);
	const next = index === -1 ? buttons[step === 1 ? 0 : buttons.length - 1] : buttons[index + step];
	if (next === undefined) return;
	event.preventDefault();
	next.focus();
}

/** The pane's body: upstream's `contentRef`, the `[data-pane-body]` beside the trigger's header. */
function paneBody(trigger: HTMLElement | null): HTMLElement | null
{
	const root = trigger?.closest<HTMLElement>("[data-pane-root]") ?? null;
	return root?.querySelector<HTMLElement>("[data-pane-body]") ?? root;
}

/** Upstream `ut`: the element holding focus inside the pane body, if any. */
function focusedInBody(trigger: HTMLElement | null): HTMLElement | null
{
	const body = paneBody(trigger);
	const active = document.activeElement;
	return body !== null && active instanceof HTMLElement && body.contains(active) ? active : null;
}

/**
 * Upstream `dt` for `pressFocus:"body"`: after a pick, focus goes back to what held it in the pane body before
 * the open, or else to the body itself, made focusable for the purpose.
 */
function bodyFocusTarget(trigger: HTMLElement | null, focused: HTMLElement | null): HTMLElement | null
{
	if (focused?.isConnected === true) return focused;
	const body = paneBody(trigger);
	if (body === null) return null;
	if (!body.hasAttribute("tabindex")) body.tabIndex = -1;
	return body;
}

function swapLeftRight(edge: PaneEdge): PaneEdge
{
	if (edge === "left") return "right";
	if (edge === "right") return "left";
	return edge;
}

interface LayoutButtonProps
{
	label: string;
	icon: ReactNode;
	active: boolean;
	onClick: () => void;
}

/** Upstream `Ct`. */
function LayoutButton({label, icon, active, onClick}: LayoutButtonProps)
{
	return (
		<Tooltip content={label} side="top" triggerIsChild>
			<button
				type="button"
				aria-label={label}
				aria-pressed={active}
				data-cds-pressed-variant="selected"
				onClick={onClick}
				className={LAYOUT_BUTTON_CLASS}
			>
				<span aria-hidden className={LAYOUT_BUTTON_FILL_CLASS} />
				<span className={active ? "relative inline-flex" : `relative inline-flex ${INACTIVE_ICON_CLASS}`}>
					{icon}
				</span>
			</button>
		</Tooltip>
	);
}

/** Upstream `wt`: a labelled ButtonGroup section. */
function LayoutSection({label, children}: {label: string; children: ReactNode})
{
	return (
		<div className="flex flex-col">
			<div role="presentation" className={SECTION_LABEL_CLASS}>
				{label}
			</div>
			<div className="flex px-1">
				<ButtonGroup label={label}>{children}</ButtonGroup>
			</div>
		</div>
	);
}

export interface PaneLayoutPopoverProps
{
	isExpanded: boolean;
	/** A phone keeps the expanded toggle icon-only. */
	phone: boolean;
	/** The ⇧⌘\\ chord in tooltip form and in `aria-keyshortcuts` form. */
	shortcut: string;
	ariaKeyShortcuts: string;
	triggerRef: RefObject<HTMLButtonElement | null>;
	onToggleExpand: () => void;
	atEdge: (edge: PaneEdge) => boolean;
	onMove: (edge: PaneEdge) => void;
}

/**
 * Upstream's pane layout popover (c4db265df `q` + `zt`, gate `__gb__414699090`): the pane header's Expand button
 * still toggles expand on a left click, while hover, right-click, ArrowDown or a 500ms touch long-press open a
 * popover to move the pane to a window edge or, from its Expand / Collapse row (`Xn`), toggle expand. Upstream's
 * Fill and arrange group only renders for a channel-thread host, never for a tiled side pane.
 */
export function PaneLayoutPopover({
	isExpanded,
	phone,
	shortcut,
	ariaKeyShortcuts,
	triggerRef,
	onToggleExpand,
	atEdge,
	onMove,
}: PaneLayoutPopoverProps)
{
	const [open, setOpen] = useState(false);
	/**
	 * Opens go through the handle so Base UI records their reason: a bare `open` flip keeps the last one, and a stale
	 * `trigger-hover` disables the popup's initial focus.
	 */
	const [handle] = useState(() => BasePopover.createHandle());
	const triggerId = useId();
	const popupRef = useRef<HTMLDivElement>(null);
	/** `N`: a mouse press on the trigger blocks a hover-open until the pointer leaves. */
	const pressBlocksHover = useRef(false);
	/** `ce`: opened by click or keyboard, so a pointer leave doesn't close it. */
	const sticky = useRef(false);
	/** `P` plus the pointer type: a keyboard or touch open focuses the popup itself, a mouse open its first button. */
	const openInput = useRef<OpenInput>("mouse");
	/** The pointer type of the last press on the trigger. */
	const pressPointerType = useRef<string>("mouse");
	/** `bodyFocusRef`: what held focus in the pane body when the trigger was pressed or the popup opened. */
	const bodyFocus = useRef<HTMLElement | null>(null);
	/** Set by a pick: where focus lands once the popup closes, instead of the trigger. */
	const pickedFocus = useRef<HTMLElement | null>(null);
	/** The last close was a pick, so Base UI's final focus stands down for the explicit one below. */
	const closedByPick = useRef(false);
	/** `le`: a long-press opened it, so the click after the release is swallowed. */
	const longPressOpened = useRef(false);
	const longPress = useRef<
	{
		x: number;
		y: number;
		timer: number;
	} | null>(null);
	const label = isExpanded ? "Show session" : "Expand";
	/** Upstream `c510245c9` `a`: the expanded toggle spells its label out beside the icon, and drops the shortcut. */
	const worded = isExpanded && !phone;

	function cancelLongPress()
	{
		if (longPress.current === null) return;
		window.clearTimeout(longPress.current.timer);
		longPress.current = null;
	}

	useEffect(() => cancelLongPress, []);

	/**
	 * Upstream `onPicked` -> `Pe(target)`: focus the pick's target explicitly once the close commits. Base UI's own
	 * return focus is unreliable here, since a hover close for the pointer that left the trigger, landing just before
	 * the pick commits, makes it skip the return and leaves focus on document.body.
	 */
	useEffect(() =>
	{
		if (open) return;
		const target = pickedFocus.current;
		pickedFocus.current = null;
		if (target?.isConnected === true)
			target.focus(
				{
					preventScroll: true,
				},
			);
	}, [open]);

	/** Upstream `onBeforeOpen` / `onTriggerPointerDown`: keep the last element focused in the pane body. */
	function recordBodyFocus()
	{
		bodyFocus.current = focusedInBody(triggerRef.current) ?? bodyFocus.current;
	}

	function openFrom(reason: OpenReason)
	{
		recordBodyFocus();
		openInput.current =
			reason === "keyboard" ? "keyboard" : pressPointerType.current === "touch" ? "touch" : "mouse";
		sticky.current = true;
		handle.open(triggerId);
	}

	function close()
	{
		sticky.current = false;
		setOpen(false);
	}

	function pick(action: () => void)
	{
		pickedFocus.current = bodyFocusTarget(triggerRef.current, bodyFocus.current);
		closedByPick.current = pickedFocus.current !== null;
		bodyFocus.current = null;
		action();
		close();
	}

	function onPointerDown(event: ReactPointerEvent<HTMLButtonElement>)
	{
		pressPointerType.current = event.pointerType;
		if (event.pointerType === "mouse" && event.button === 0) pressBlocksHover.current = true;
		recordBodyFocus();
		cancelLongPress();
		longPressOpened.current = false;
		if (event.pointerType === "mouse") return;
		const timer = window.setTimeout(() =>
		{
			longPress.current = null;
			longPressOpened.current = true;
			openFrom("click");
		}, PANE_LAYOUT_LONG_PRESS_MS);
		longPress.current =
		{
			x: event.clientX,
			y: event.clientY,
			timer,
		};
	}

	function onPointerMove(event: ReactPointerEvent<HTMLButtonElement>)
	{
		const start = longPress.current;
		if (start === null) return;
		if (
			Math.abs(event.clientX - start.x) > PANE_LAYOUT_LONG_PRESS_SLOP_PX ||
			Math.abs(event.clientY - start.y) > PANE_LAYOUT_LONG_PRESS_SLOP_PX
		)
			cancelLongPress();
	}

	const rtl = open && pageIsRtl();
	const tiled = !isExpanded;

	return (
		<PopoverRoot
			handle={handle}
			open={open}
			onOpenChange={(nextOpen, details) =>
			{
				const hover = details.reason === "trigger-hover";
				if (hover && (nextOpen ? pressBlocksHover.current || sticky.current : sticky.current))
				{
					details.cancel();
					return;
				}
				if (nextOpen && hover) openInput.current = "mouse";
				if (nextOpen)
				{
					recordBodyFocus();
					closedByPick.current = false;
				}
				if (!nextOpen) sticky.current = false;
				setOpen(nextOpen);
			}}
		>
			<Tooltip
				content={label}
				{...(worded
					? {}
					:
						{
							shortcut,
						})}
				delay={700}
			>
				<PopoverTrigger
					ref={triggerRef}
					handle={handle}
					id={triggerId}
					type="button"
					openOnHover
					aria-label={label}
					aria-keyshortcuts={worded ? undefined : ariaKeyShortcuts}
					{...(open
						?
							{
								"data-pane-layout-popup-open": "",
							}
						: {})}
					onPointerDown={onPointerDown}
					onPointerMove={onPointerMove}
					onPointerUp={cancelLongPress}
					onPointerCancel={cancelLongPress}
					onPointerLeave={() =>
					{
						cancelLongPress();
						pressBlocksHover.current = false;
					}}
					onClick={(event) =>
					{
						event.preventBaseUIHandler();
						const swallowed = longPressOpened.current && !fromKeyboard(event);
						longPressOpened.current = false;
						if (swallowed) return;
						onToggleExpand();
						if (open) close();
					}}
					onKeyDown={(event) =>
					{
						if (
							event.key !== "ArrowDown" ||
							event.altKey ||
							event.ctrlKey ||
							event.metaKey ||
							event.shiftKey
						)
							return;
						event.preventDefault();
						openFrom("keyboard");
					}}
					onContextMenu={(event) =>
					{
						event.preventDefault();
						cancelLongPress();
						openFrom(contextMenuFromKeyboard(event) ? "keyboard" : "click");
					}}
					className={worded ? PANE_HEADER_TEXT_BUTTON_CLASS : PANE_HEADER_ICON_BUTTON_CLASS}
				>
					<Icon
						name={isExpanded ? "Collapse" : "Expand"}
						size="sm"
						{...(worded
							?
								{
									className: "-ms-1",
								}
							: {})}
					/>
					{worded ? label : null}
				</PopoverTrigger>
			</Tooltip>
			<PopoverContent
				side="bottom"
				align="end"
				sideOffset={6}
				popupRef={popupRef}
				ariaLabel="Layout"
				initialFocus={() =>
				{
					const popup = popupRef.current;
					if (openInput.current !== "mouse") return popup;
					return popup?.querySelector<HTMLButtonElement>("button:not(:disabled)") ?? true;
				}}
				finalFocus={() => !closedByPick.current}
				onKeyDown={(event) =>
				{
					roveButtons(event, rtl);
				}}
				className={POPUP_CLASS}
			>
				<LayoutSection label="Move to">
					{EDGES.map((edge) =>
					{
						const target = rtl ? swapLeftRight(edge) : edge;
						const held = tiled && atEdge(target);
						return (
							<LayoutButton
								key={edge}
								label={EDGE_LABELS[edge]}
								icon={<Icon name={EDGE_ICONS[edge]} size="md" />}
								active={held}
								onClick={() =>
								{
									pick(() =>
									{
										if (held) return;
										if (isExpanded && atEdge(target)) onToggleExpand();
										else onMove(target);
									});
								}}
							/>
						);
					})}
				</LayoutSection>
				<div className="flex flex-col">
					<div role="separator" data-slot="menu-separator" className={SEPARATOR_CLASS} />
					<button
						type="button"
						aria-keyshortcuts={ariaKeyShortcuts}
						onClick={() =>
						{
							pick(onToggleExpand);
						}}
						className={LAYOUT_ROW_CLASS}
					>
						<Icon name={isExpanded ? "Collapse" : "Expand"} size="md" />
						<span className="min-w-0 flex-1 truncate text-start">{isExpanded ? "Collapse" : "Expand"}</span>
						<Shortcut
							keys={shortcut}
							variant="text"
							hidden
							className="ms-md shrink-0 text-footnote touch:hidden"
						/>
					</button>
				</div>
			</PopoverContent>
		</PopoverRoot>
	);
}
