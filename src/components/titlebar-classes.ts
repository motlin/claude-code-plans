/**
 * Upstream's titlebar trail controls, ghost icon-only cds Buttons: the control-token square (24px default, 28px
 * comfortable on a fine pointer under panels, 32px comfortable otherwise) at the density radius, primary ink,
 * ghost-selected with primary ink when pressed, and a squish on press. Under fizzy-lake `color` the paint is the
 * ghost-button hover for hover and press alike, and only box-shadow transitions (upstream bcb2865eb1).
 */
export const TITLEBAR_ICON_BUTTON_CLASS =
	"flex size-[var(--cds-h-control)] shrink-0 cursor-pointer items-center justify-center rounded-[var(--upstream-radius)] text-primary btn-squish stacks:[--btn-squish-paint:box-shadow_60ms_cubic-bezier(0.165,0.84,0.44,1)] hover:bg-fill-ghost-hover aria-pressed:bg-fill-ghost-selected aria-pressed:text-primary stacks:hover:bg-fill-button-ghost-hover stacks:aria-pressed:bg-fill-button-ghost-hover hide-focus-ring focus-visible:outline-hidden focus-visible:shadow-focus";

/**
 * The session header's inline insets: sidebar clearance at the start, relative to the tile inset, and the end clearance
 * as `--session-header-end` (16px, 12px from sm; line mode's per-edge scrollbar lane in globals.css). Without panels
 * the header pads its own end. Under panels the titlebar's trail takes the clearance (`SESSION_TRAIL_END_CLASS`), like
 * upstream's `pe-[var(--rail-row-end)]` row inside an unpadded `epitaxy-titlebar`, so the toolbar box and its hairline
 * reach the column's end edge while the trail buttons stay put.
 */
export function sessionLiftedHeaderClass(panels: boolean): string
{
	const insets = "ps-[var(--tile-title-start,0px)] [--session-header-end:1rem] sm:[--session-header-end:0.75rem]";
	return panels ? insets : `${insets} pe-[var(--session-header-end)]`;
}

/** Session chrome sits above its scrollport with the lifted header's inline insets. */
export function sessionStickyHeaderClass(panels: boolean): string
{
	return `relative z-10 shrink-0 bg-surface-2 ${sessionLiftedHeaderClass(panels)}`;
}

/** The environment icon's slot before the session title, 6px clear of the title's text. */
export const ORIGIN_SLOT_CLASS = "flex size-[var(--cds-h-control)] shrink-0 items-center justify-center me-1.5";

/**
 * The start pad that lines text under the titlebar up with the title: the environment icon's slot (ORIGIN_SLOT_CLASS),
 * plus, from sm, the px-2 of the wide title row the titlebar is lifted into.
 */
export const TITLE_TEXT_START_CLASS =
	"ps-[calc(var(--cds-h-control)+0.375rem)] sm:ps-[calc(var(--cds-h-control)+0.875rem)]";

/** Upstream's `span[data-slot=title-preview]`: the title's text classes without the button chrome. */
export const TITLE_PREVIEW_CLASS = "truncate text-body font-control-regular text-primary select-none";

/** The titlebar trail's end clearance under panels; 0 outside a session header. */
export const SESSION_TRAIL_END_CLASS = "pe-[var(--session-header-end,0px)]";
