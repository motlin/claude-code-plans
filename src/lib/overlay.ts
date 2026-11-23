/**
 * Upstream's cds overlay marker (shared-frame `gT`/`T8`/`fc`): every open Popover and Dialog/AlertDialog popup
 * carries `data-cds-overlay=""`, every open Menu and ContextMenu popup `data-cds-overlay="menu"`, and Base UI
 * toggles `data-open` on it. Readers test presence only. Tooltips,
 * InfoTips, Combobox/Select popups, PreviewCards, Toasts and CoachMarks stay unmarked.
 */
export const OVERLAY_ATTR = "data-cds-overlay";

export const OPEN_OVERLAY_SELECTOR = `[${OVERLAY_ATTR}][data-open]`;

/** Spread on an overlay popup element before its own props, as upstream's `{[gT]:""}`. */
export const overlayAttrs =
{
	[OVERLAY_ATTR]: "",
} as const;

/** Spread on a Menu or ContextMenu popup, as upstream's menu-stack `overlayAttrs` (`fc`, `{[gT]:"menu"}`). */
export const menuOverlayAttrs =
{
	[OVERLAY_ATTR]: "menu",
} as const;

const DOCUMENT_NODE = 9;

function isDocument(node: Document | Element): node is Document
{
	return node.nodeType === DOCUMENT_NODE;
}

/**
 * Upstream `qW`: whether `element` or an ancestor has inline `display: none`, as a kept-alive hidden view does.
 * Stylesheet-only hiding does not count; upstream reads `style.display` only.
 */
export function isInHiddenView(element: Element): boolean
{
	for (let node: Element | null = element; node !== null; node = node.parentElement)
	{
		if ((node instanceof HTMLElement || node instanceof SVGElement) && node.style.display === "none") return true;
	}
	return false;
}

/**
 * Upstream `zI` (formerly `op`): whether an open overlay exists in `target`'s document that is neither
 * `target` nor an ancestor of it, skipping overlays in a hidden view. With no target it checks `document`
 * (false during SSR), so any visible open overlay counts.
 */
export function isAnotherOverlayOpen(target?: Document | Element | null): boolean
{
	const node = target ?? (typeof document === "undefined" ? undefined : document);
	if (node === undefined) return false;
	const doc = isDocument(node) ? node : node.ownerDocument;
	for (const element of doc.querySelectorAll(OPEN_OVERLAY_SELECTOR))
	{
		if (element !== node && !element.contains(node) && !isInHiddenView(element)) return true;
	}
	return false;
}
