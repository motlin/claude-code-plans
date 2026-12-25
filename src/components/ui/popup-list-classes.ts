/** Upstream's `FC`: the popup list's gutter, around the scroller. */
export const POPUP_LIST_GUTTER_CLASS = "flex min-h-0 flex-1 flex-col overflow-hidden rounded-[inherit] p-1";
/** Upstream's `wI`: the popup list's scroller, which owns the scroll-fade-y edge fade. */
export const POPUP_LIST_SCROLL_CLASS =
	"min-h-0 flex-1 overflow-y-auto overflow-x-hidden scroll-fade-y outline-none focus-visible:outline-hidden max-h-[var(--cds-popup-list-max-h,none)]";
/** The listbox itself: no overflow and no padding of its own. */
export const POPUP_LISTBOX_CLASS = "outline-none focus-visible:outline-hidden";

/**
 * Upstream's cds Select search (shared-frame `aO`): a full-width field bled over the popup's menu gutter with a
 * bottom rule; `--cds-border` is local `border-border` and `text-muted` is local `text-ink-muted`.
 */
export const POPUP_SEARCH_CLASS =
	"-mx-[var(--cds-menu-gutter,0.25rem)] -mt-[var(--cds-menu-gutter,0.25rem)] mb-1 block w-[calc(100%+2*var(--cds-menu-gutter,0.25rem))] shrink-0 cds-reset bg-transparent border-0 border-b border-b-border outline-none focus-visible:outline-hidden px-[calc(var(--cds-pad-md)+var(--cds-menu-gutter,0.25rem))] py-2 text-body font-normal text-primary placeholder:text-ink-muted";

/** A muted line in place of rows, such as a loading or failure message. */
export const POPUP_NOTE_CLASS = "px-2 comfortable:px-2.5 py-1 text-footnote text-[var(--menu-muted)] empty:hidden";
