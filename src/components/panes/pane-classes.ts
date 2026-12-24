/**
 * Upstream pane header icon buttons: cds Button[data-cds-icon-only][data-cds-ghost]: control-height ghost squares (28px) with the 8px cds radius, in primary ink with the 5% ghost hover fill.
 * A pressed toggle (aria-pressed=true) keeps a transparent background and turns its icon accent ink.
 */
export const PANE_HEADER_ICON_BUTTON_CLASS =
	"flex h-control w-control aspect-square shrink-0 cursor-pointer items-center justify-center rounded-[var(--upstream-radius)] px-0 text-primary transition-colors hover:bg-fill-ghost-hover aria-pressed:bg-transparent aria-pressed:text-upstream-accent";

/**
 * Upstream's worded pane header button (`cds-btn-wraps cds-btn-cap text-start`): the icon button's control-height ghost
 * face, sized by its text.
 */
export const PANE_HEADER_TEXT_BUTTON_CLASS =
	"flex h-control shrink-0 cursor-pointer items-center gap-1 rounded-[var(--upstream-radius)] px-2 text-start text-body text-primary transition-colors hover:bg-fill-ghost-hover";

/**
 * Upstream's pane scroller room for a floated composer (c87036da5, cc48454a6, shared-943, c20c585fd): under an expanded
 * pane's `data-box-floats` root, the scroller pads its foot and scroll padding by the `--box-room` the slot measures.
 */
export const BOX_ROOM_SCROLL_CLASS =
	"in-data-box-floats:pb-(--box-room) in-data-box-floats:scroll-pb-[var(--box-line-room,var(--box-room))]";
