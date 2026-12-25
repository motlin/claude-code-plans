/**
 * The frame around the docked composer on the session and home routes, kept in a module of its
 * own so the hard-load fallback (app-shell-fallback.tsx) paints the same boxes without pulling the
 * session page or the home composer into the shell bundle.
 */

/**
 * Upstream's rounded chat card, which holds the transcript and the composer dock. `epitaxy-chat-panel` is upstream's
 * name for it, which the session outline's gutter variants select on.
 */
export const SESSION_TILE_CLASS =
	"epitaxy-chat-panel @container flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-r7 bg-surface-2 shadow-panel-sm";

/**
 * The session's sticky footer: the composer dock, opaque to the viewport bottom with a fade over the transcript. It
 * caps at the scrollport's height (`useScrollGutterVar`), standing in for upstream's min-h-0 flex parent, so the dock
 * column below it can overflow and scroll. Floated over an expanded pane (`[data-box-over]`), it drops its own surface,
 * fade and bottom inset, as upstream's floating box-over-pane slot is transparent and its 20px foot is the inset, and
 * its z-index, so the idle pill's face paints over it. The chin's frame hangs 8px below the footer (its focus-ring pad);
 * layout containment keeps that out of the scroll range, or the composer would rise 8px at the transcript's end.
 * Below md the chin's `-mb-2.5` hangs its row 2px lower than its 8px pad, so the footer pads at least those 2px. A phone
 * also has no 8px gap under the chat tile, so there the footer adds one, which holds the row's focus rings.
 */
export const SESSION_FOOTER_CLASS =
	"sticky contain-layout bottom-0 z-10 shrink-0 flex max-h-(--session-scrollport-height) flex-col pb-[max(var(--session-dock-bottom,max(env(safe-area-inset-bottom),9px)),var(--session-dock-floor,0px))] max-md:[--session-dock-floor:2px] max-sm:[--session-dock-floor:10px] bg-surface-2 before:pointer-events-none before:absolute before:inset-x-0 before:bottom-full before:h-8 before:bg-linear-to-b before:from-transparent before:to-surface-2 in-data-box-over:z-auto in-data-box-over:bg-transparent in-data-box-over:pb-0 in-data-box-over:before:hidden";

/**
 * The session dock's column, which the composer and its strips stack in. A docked approval card is the one child
 * that shrinks, down to upstream's 144px floor (208px in a tile at most 500px wide). Upstream's live dock column
 * carries no vh-max-420 tokens (2026-11-22). Like upstream's dock (`PW`) it is min-h-0, and only a dock holding a card
 * shrinks.
 */
export const SESSION_DOCK_COLUMN_CLASS =
	"chat-dock-column relative flex flex-col min-h-0 not-has-[.epitaxy-approval-card]:shrink-0 gap-1.5 comfortable:gap-2 [&>*]:shrink-0 [&_.epitaxy-approval-card]:shrink supports-[flex-basis:content]:[&_.epitaxy-approval-card]:basis-[content] supports-[flex-basis:content]:[&_.epitaxy-approval-card]:h-[var(--approval-dock-floor,144px)] [.epitaxy-chat-panel_&]:[@container_tile-slot_(max-width:500px)]:[--approval-dock-floor:208px]";

/**
 * Upstream's chat column (`jW`) around the dock: while the dock overflows it (`data-column-overflows`, set by
 * `pinPromptInView`), it becomes a reversed scroller that starts at the dock's end.
 */
export const SESSION_DOCK_OVERFLOW_CLASS =
	"relative flex min-h-0 flex-col u-hidden-scrollbar scroll-pt-2 scroll-pb-14 data-[column-overflows]:pointer-events-auto data-[column-overflows]:-mb-2 data-[column-overflows]:flex-col-reverse data-[column-overflows]:overflow-x-hidden data-[column-overflows]:overflow-y-auto data-[column-overflows]:pb-2";

/** The sticky footer's wrapper around the dock: passes the footer's cap down to the overflow column. */
export const SESSION_DOCK_WRAPPER_CLASS = "flex min-h-0 flex-col";
