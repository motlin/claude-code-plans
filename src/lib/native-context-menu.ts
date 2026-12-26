/*
 * When a right-click (or long press) belongs to the browser's own context menu
 * rather than a custom one. Ported from claude.ai/code's transcript menu host
 * (`Qx` in c01e7498d): `Ex`/`jx`/`Mx`/`Px` (press on selectable text) and `Nx`
 * (press near the selection). Upstream's mouse branch (`wx`/`Rx`/`eS`) opens the
 * browser menu over the selection only in a row without `onAttachAsContext`;
 * every transcript row has one now that tool calls render as TurnStatusStep
 * rows in the turn's menu host, so that branch is left out. Upstream also walks
 * open shadow roots; local transcripts render none, so that branch is left out too.
 */
import type {MouseEvent as ReactMouseEvent} from "react";

/** Upstream `Kx`: hit-test slop around text and selection boxes, in px. */
const SLOP = 2;

/** Either caret hit test may be missing: Safari before 18.4 has only `caretRangeFromPoint`, jsdom neither. */
interface CaretDocument
{
	caretPositionFromPoint?: (x: number, y: number) => CaretPosition | null;
	caretRangeFromPoint?: (x: number, y: number) => Range | null;
}

function caretAt(
	document: CaretDocument,
	x: number,
	y: number,
):
{
	node: Node;
	offset: number;
} | null
{
	const position = document.caretPositionFromPoint?.(x, y);
	if (position)
		return {
			node: position.offsetNode,
			offset: position.offset,
		};
	const range = document.caretRangeFromPoint?.(x, y);
	return range
		?
			{
				node: range.startContainer,
				offset: range.startOffset,
			}
		: null;
}

function inRect(rect: DOMRect | undefined, x: number, y: number, slop: number): boolean
{
	return (
		rect !== undefined &&
		x >= rect.left - slop &&
		x <= rect.right + slop &&
		y >= rect.top - slop &&
		y <= rect.bottom + slop
	);
}

/** Upstream `Mx`: one of `text`'s line boxes holds the point, with half the leading as vertical slop. */
function pointOnTextBox(window: Window, text: Node, parent: Element, x: number, y: number): boolean
{
	const range = window.document.createRange();
	range.selectNodeContents(text);
	let lineHeight: number | undefined;
	for (const rect of range.getClientRects())
	{
		if (x < rect.left - SLOP || x > rect.right + SLOP) continue;
		lineHeight ??= Number.parseFloat(window.getComputedStyle(parent).lineHeight);
		const slop =
			SLOP + (Number.isFinite(lineHeight) ? Math.max(0, (lineHeight - (rect.bottom - rect.top)) / 2) : 0);
		if (y >= rect.top - slop && y <= rect.bottom + slop) return true;
	}
	return false;
}

/** Upstream `Px`: the text is selectable (not inside a link or button in `root`, nor `user-select: none`). */
function selectable(window: Window, element: Element, root: Element): boolean
{
	const control = element.closest("a[href], button");
	if (control !== null && root.contains(control)) return false;
	for (let node: Element | null = element; node !== null; node = node.parentElement)
	{
		const style = window.getComputedStyle(node);
		const userSelect = style.userSelect || style.getPropertyValue("-webkit-user-select");
		if (userSelect === "none") return false;
		if (userSelect && userSelect !== "auto") return true;
	}
	return true;
}

/** Upstream `Ex`: the press at `x`,`y` lands on selectable text inside `root`. */
function pressOnText(window: Window, x: number, y: number, root: Element): boolean
{
	const node = caretAt(window.document, x, y)?.node;
	if (node?.nodeType !== Node.TEXT_NODE) return false;
	const parent = node.parentElement;
	return (
		parent !== null &&
		pointOnTextBox(window, node, parent, x, y) &&
		root.contains(parent) &&
		selectable(window, parent, root)
	);
}

/** Upstream `Nx`: the press at `x`,`y` lands within `SLOP` of a selection box. */
function pressNearSelection(window: Window, x: number, y: number): boolean
{
	const selection = window.getSelection();
	if (!selection || selection.isCollapsed) return false;
	for (let index = 0; index < selection.rangeCount; index++)
	{
		for (const rect of selection.getRangeAt(index).getClientRects())
		{
			if (inRect(rect, x, y, SLOP)) return true;
		}
	}
	return false;
}

function pointerTypeOf(event: ReactMouseEvent): string | undefined
{
	return (event.nativeEvent as Partial<PointerEvent>).pointerType;
}

/** Upstream `$x`: a touch lands on selectable text or on the selection, which the browser handles. */
export function touchOnTextOrSelection(element: Element, x: number, y: number): boolean
{
	const window = element.ownerDocument.defaultView;
	return window !== null && (pressOnText(window, x, y, element) || pressNearSelection(window, x, y));
}

/**
 * Upstream `he`'s native branch: a touch (or a pen press other than its
 * barrel button) on text or the selection. Mouse and keyboard menus stay custom.
 */
export function wantsNativeContextMenu(event: ReactMouseEvent): boolean
{
	const pointerType = pointerTypeOf(event);
	return (
		(pointerType === "touch" || (pointerType === "pen" && event.button !== 2)) &&
		touchOnTextOrSelection(event.currentTarget, event.clientX, event.clientY)
	);
}

/*
 * Popups that opt out of the browser's context menu. Upstream's cds `Menu.Popup` adds nothing on `contextmenu`;
 * each call site opts in through its `onContextMenu` (shared-1 `ik`/`I0`, and the plain `qw`/`xT`/`Yi`).
 */

/** Upstream `qw`/`xT`/`Yi`/`ki`: a right-click anywhere inside the popup never shows the browser menu. */
export function preventNativeContextMenu(event: {preventDefault: () => void}): void
{
	event.preventDefault();
}

/** `MenuContent` popupProps for a menu that opts in to {@link preventNativeContextMenu}. */
export const SUPPRESS_NATIVE_MENU_POPUP_PROPS =
{
	onContextMenu: preventNativeContextMenu,
} as const;

/** Upstream `Zd`: targets whose right-click keeps the browser menu. */
export const NATIVE_MENU_TARGETS =
	'input, textarea, select, [contenteditable]:not([contenteditable="false"]), a[href], img, video, audio, [role="menu"]';

/** Upstream `ia`: the controls in a pane's header row, whose right-click is not one on the row's blank space. */
export const HEADER_CONTROL_TARGETS =
	'a, button, input, label, select, textarea, summary, [contenteditable], [role="button"], [role="checkbox"], [role="radio"], [role="switch"], [role="tab"], [data-cds-disabled-reason-wrapper]';

/**
 * Upstream `ik`: whether a `contextmenu` reaching `root` should suppress the browser menu. Not when it is already
 * prevented, when `root` is off the native path (it only reached the handler through a React portal), when it
 * started on (or inside) a native-menu target, or when a non-blank selection touches `root`.
 */
export function suppressesNativeMenu(
	event:
	{
		defaultPrevented: boolean;
		nativeEvent: Event;
	},
	root: Element,
): boolean
{
	if (event.defaultPrevented) return false;
	const path = event.nativeEvent.composedPath();
	const rootIndex = path.indexOf(root);
	if (
		rootIndex === -1 ||
		path.slice(0, rootIndex + 1).some((target) => target instanceof Element && target.matches(NATIVE_MENU_TARGETS))
	)
	{
		return false;
	}
	const selection = root.ownerDocument.getSelection();
	return !(
		selection !== null &&
		selection.rangeCount > 0 &&
		selection.toString().trim() !== "" &&
		selection.getRangeAt(0).intersectsNode(root)
	);
}

/** Upstream `I0`: suppress the browser menu in a popover unless the press is on a native target or selected text. */
export function preventNativeMenuOutsideText(event: ReactMouseEvent): void
{
	if (suppressesNativeMenu(event, event.currentTarget)) event.preventDefault();
}
