import {createContext, type KeyboardEvent, type RefObject, useContext} from "react";

import {ICON_SLOT_CLASS, ICON_SLOT_FIRST_LINE_CLASS} from "../../lib/icon-sizes";
import {LayerDepthContext, useLayerClass} from "./layer-depth";
import {layerZ, type OverlayKind} from "../../lib/overlay-layers";

/* The pieces of the menu primitive that both the anchored popup (./menu) and the lazy sheet (./menu-sheet) use. */

export type MenuKind = "Menu" | "ContextMenu";

export const MenuKindContext = createContext<MenuKind>("Menu");

/* An anchored row's glyph fills its size-icon box (20px). */
const ICON_GLYPH_CLASS = "[&_svg]:size-icon";
/* Literals, so Tailwind's scanner emits both. */
const TWO_LINE_PB_CLASS =
	"pb-[calc((var(--cds-h-control)-var(--upstream-text-body)-var(--upstream-leading-footnote)+var(--upstream-text-footnote))/2)]";
const PANELS_TWO_LINE_PB_CLASS =
	"panels-fine:pb-[calc((var(--cds-h-control)-var(--upstream-text-body)-var(--upstream-leading-footnote)+var(--upstream-text-footnote))/2)]";
export const MENU_CLASSES =
{
	/* Upstream's radius + gutter: 8 + 4 = 12, or 8 + 6 = 14 under fizzy-lake panels on a fine pointer. */
	popup: "rounded-card panels-fine:rounded-menu-comfortable",
	/* Upstream's `--cds-menu-gutter`: 0.25rem, 0.375rem under panels (fine pointer), where the scroller
	   also has no 1px transparent bottom border. */
	scroller: "panels-fine:p-1.5 panels-fine:border-b-0",
	text: "text-[14px]/[20px]",
	/* Rows are upstream's h-control (32, 28 under panels on a fine pointer) with py (h-control - 20) / 2. */
	item: "rounded-r6 px-2.5 py-1.5 panels-fine:py-1",
	singleLine: "h-8 panels-fine:h-7 items-center",
	/* The same formula: 5px under panels on a fine pointer (28px control), 7px otherwise; restated under panels-fine
	   so the item's `panels-fine:py-1` doesn't win. */
	twoLine: `min-h-8 panels-fine:min-h-7 items-start ${TWO_LINE_PB_CLASS} ${PANELS_TWO_LINE_PB_CLASS}`,
	separator: "mx-2.5",
	icon: ICON_GLYPH_CLASS,
	gap: "gap-2",
	iconSlot: ICON_SLOT_CLASS,
	iconSlotTwoLine: ICON_SLOT_FIRST_LINE_CLASS,
	trailingGroup: "ms-4 flex shrink-0 items-center gap-2",
	digitTrailing: "flex shrink-0 items-center gap-2 ms-4 h-[1lh] self-start",
	iconBox: "size-5",
} as const;

/** Upstream's `ta("lg")` rows, which a sheet lays over the menu's own. */
export const SHEET_SIZING =
{
	...MENU_CLASSES,
	/* A sheet is a coarse-pointer surface, so the panels fine-pointer sizes never apply. */
	popup: "rounded-card",
	scroller: "",
	twoLine: "min-h-8 items-start",
	text: "text-[15px]/[22px]",
	item: "rounded-r7 px-2.5 py-[9px]",
	singleLine: "min-h-10 items-center",
	separator: "mx-2.5",
	/* The lg scale's size-icon box is 24px, but upstream keeps the 20px glyph in it. */
	icon: "[&_svg]:size-5",
};

/**
 * A sheet's row size: upstream's `ta("lg")` by default, or the base rows its ModelSelector
 * keeps (no `data-size`).
 */
export type SheetSize = "lg" | "base";

/** The size a root sheet chose, which its drilled levels inherit. */
export const SheetSizeContext = createContext<SheetSize>("lg");

/** Whether the enclosing popup is a sheet, whose rows take the lg size. */
export const MenuLgContext = createContext(false);

export function useMenuSizing()
{
	return useContext(MenuLgContext) ? SHEET_SIZING : MENU_CLASSES;
}

/** The band each menu kind draws in. */
const MENU_BAND =
{
	Menu: "menu",
	ContextMenu: "contextmenu",
} as const satisfies Record<MenuKind, OverlayKind>;

/**
 * Base UI's backdrop (a modal or context menu's fixed inset-0 sibling of the positioner) takes the positioner's
 * stacking, as upstream's does, so an outside click over a dialog lands on it and shuts only the menu.
 * Literals per layer depth, so Tailwind's scanner emits them.
 */
const PORTAL_CLASS =
{
	Menu: [
		"[&>[data-base-ui-inert]]:z-[120]",
		"[&>[data-base-ui-inert]]:z-[220]",
		"[&>[data-base-ui-inert]]:z-[320]",
		"[&>[data-base-ui-inert]]:z-[420]",
		"[&>[data-base-ui-inert]]:z-[520]",
	],
	ContextMenu: [
		"[&>[data-base-ui-inert]]:z-[130]",
		"[&>[data-base-ui-inert]]:z-[230]",
		"[&>[data-base-ui-inert]]:z-[330]",
		"[&>[data-base-ui-inert]]:z-[430]",
		"[&>[data-base-ui-inert]]:z-[530]",
	],
} as const satisfies Record<MenuKind, readonly string[]>;

/** The enclosing menu's stacking: its portal and positioner classes, and the z-index of a sheet level drilled over it. */
export function useMenuLayer()
{
	const kind = useContext(MenuKindContext);
	const depth = useContext(LayerDepthContext);
	const band = MENU_BAND[kind];
	return {
		portalClass: PORTAL_CLASS[kind][depth],
		positionerClass: `${useLayerClass(band)} outline-none`,
		nestedZ: layerZ(band, depth + 1),
	};
}

/** One sheet level's link to its tree: the shared tree id, and how a submenu marks this level drilled. */
export interface SheetLevel
{
	treeId: string;
	setDrilled: (drilled: boolean) => void;
}

export const SheetLevelContext = createContext<SheetLevel | null>(null);

/** The submenu a drilled level belongs to: its trigger, for the title, and how Back closes it. */
export interface SubmenuControl
{
	triggerRef: RefObject<HTMLElement | null>;
	close: () => void;
}

export const SubmenuControlContext = createContext<SubmenuControl | null>(null);

export function useItemClass(twoLine = false, gap?: string): string
{
	const sizing = useMenuSizing();
	return `flex w-full cursor-default ${twoLine ? sizing.twoLine : sizing.singleLine} ${gap ?? sizing.gap} ${sizing.item} ${sizing.text} font-control-regular outline-none select-none [--shortcut-cap-ink:var(--menu-muted)] data-[disabled]:pointer-events-none data-[disabled]:opacity-40 data-[disabled]:focus-visible:shadow-focus`;
}

export const LABEL_CLASS = "min-w-0 flex-1 truncate";

/** Upstream's eJ: a menu row's text hint is footnote-sized, hidden on touch, with tabular all-digit keys. */
export function menuHintClass(keys: string): string
{
	return /^\d+$/.test(keys)
		? "pointer-coarse:hidden text-footnote tabular-nums"
		: "pointer-coarse:hidden text-footnote";
}

/** Upstream's digit rows match the physical key, so Numpad digits and non-QWERTY layouts work. */
const DIGIT_CODE = /^(?:Digit|Numpad)([1-9])$/;

function acceleratorKey(event: KeyboardEvent<HTMLElement>): string | undefined
{
	if (event.defaultPrevented || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return undefined;
	const digit = DIGIT_CODE.exec(event.code)?.[1];
	if (digit !== undefined) return digit;
	if (event.key.length !== 1 || event.key === " ") return undefined;
	return event.key.toLowerCase();
}

export function handleAcceleratorKey(event: KeyboardEvent<HTMLElement>): void
{
	const key = acceleratorKey(event);
	if (key === undefined) return;
	const popup = event.currentTarget;
	if (!(event.target instanceof Element) || event.target.closest('[role="menu"]') !== popup)
	{
		return;
	}
	const item = Array.from(popup.querySelectorAll<HTMLElement>("[data-accelerator]")).find(
		(candidate) =>
			candidate.dataset["accelerator"] === key &&
			candidate.closest('[role="menu"]') === popup &&
			!candidate.hasAttribute("data-disabled"),
	);
	if (item === undefined) return;
	event.preventDefault();
	event.stopPropagation();
	item.click();
}

/** The id the menu root gives its sheet tree, so closing the root can reach every open level. */
export const SheetTreeIdContext = createContext<string | null>(null);

/** Closes the root menu, so a drag on any level of its sheet can dismiss the whole tree. */
export const SheetDismissContext = createContext<() => void>(() => undefined);
