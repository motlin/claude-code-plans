/**
 * Upstream's 840px home column: 32px/40px gutters, narrowing to 16px/24px when the home tile (the
 * `tile-slot` container) is at most 560px wide. Tailwind's `@max-[560px]` compiles to `< 560px`,
 * so this spells out upstream's inclusive `max-width:560px` query.
 */
export const HOME_COLUMN =
	"mx-auto w-full max-w-[840px] pr-10 pl-8 [@container_tile-slot_(max-width:560px)]:pr-6 [@container_tile-slot_(max-width:560px)]:pl-4";

/**
 * Upstream's bare /code quiet-start column (`code-column-measure code-column-gutters code-column-padding` under the
 * quiet-start wrapper): a 41rem measure with 75px gutters (`3.5rem + 8px + 11px`), which give way down to 0.75rem each
 * side once the tile is narrower than the measure plus them, as the not-beside-a-pane gutter clamp does.
 */
export const QUIET_START_COLUMN = "mx-auto w-full max-w-[calc(41rem+150px)] px-[clamp(0.75rem,(100%_-_41rem)/2,75px)]";
