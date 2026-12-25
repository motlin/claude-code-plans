import {LAYER_CLASS} from "../lib/overlay-layers";

/*
 * The slash popup's rows are `h-control` (28px), not the generic menu's 32px touch rows, so this keeps its own map.
 * Heights feed the virtualizer: a section header is `py-1` plus one footnote line per `whitespace-pre-line` line, a
 * separator 1px plus `my-1` (upstream's `mx-2.5`), and the gutter is `p-1.5`.
 */
export const SLASH_CLASSES =
{
	popup: "rounded-menu-comfortable",
	scroller: "p-1.5",
	row: "h-7 items-center gap-2 rounded-r6 px-2.5 py-1 text-[14px]/[20px]",
	header: "px-2.5 py-1 text-[13px]/[17px] font-medium text-ink-muted whitespace-pre-line",
	separator: "mx-2.5 my-1 h-px bg-border-line-muted",
	loading: "flex h-7 items-center gap-2 px-2.5",
	rowHeight: 28,
	gutter: 6,
	headerLineHeight: 17,
} as const;

export const POPUP_SURFACE_CLASS = `${LAYER_CLASS.menu[0]} flex min-w-60 max-w-[min(32rem,calc(100vw-16px))] flex-col bg-[var(--menu-bg)] text-primary shadow-[var(--menu-shadow)] select-none`;

/*
 * Upstream's positioner caps: `maxHeightCap` 384 with the grouped menu's gate off; with it on (`fixedWidth` 260) the
 * grouped empty view has no cap (the available height wins) and a typed query caps at 480.
 */
export function popupClass(compactHost: boolean, grouped: boolean): string
{
	const size = compactHost ? (grouped ? "w-[260px]" : "w-[260px] max-h-[480px]") : "w-max max-h-96";
	return `absolute bottom-full left-0 mb-2 ${size} ${POPUP_SURFACE_CLASS}`;
}
