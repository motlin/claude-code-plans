import type {CSSProperties} from "react";

/**
 * Upstream's header/list divider: the 1px `--cds-toolbar-line` border under fizzy-lake panels, else a 0.5px fill
 * (live 2026-11-28: 1px upstream, which with the 21px Compose Tab hint makes the card 574.4px).
 */
export const PALETTE_DIVIDER_CLASS =
	"border-t-[length:var(--cds-toolbar-line,0px)] border-[color:var(--color-border-line-muted)] h-[calc(0.5px_-_min(var(--cds-toolbar-line,0px),0.5px))] w-full bg-border-line-muted bg-clip-padding";

/**
 * The footer row's height with the live footer's view hint (`ViewHint` in command-palette): its (1.25rem - 1lh)
 * padding around the 1em + 6px caption keycap, 21px at 12/17. The loading skeleton's footers use it so the card
 * doesn't grow 1px at the handoff (42px Search footer, 31px Compose footer). Without the hint (a phone-latched open,
 * where Compose is unavailable) upstream's row is its 20px `min-h-5` and the skeleton keeps `h-5` (41px Search footer).
 */
export const PALETTE_FOOTER_ROW_HEIGHT = "text-caption h-[calc(1.25rem-1lh+1em+6px)]";

/** The palette card's corner, shared by the loading shell and the palette. */
export const PALETTE_RADIUS = "rounded-[calc(var(--radius-composer)+0.375rem)]";

/**
 * Upstream `m8`'s backdrop drops its transition on the closing frame (`data-[ending-style]:transition-none`): the
 * palette's exit copy (`palette-exit-copy`) draws the fade instead.
 */
const BACKDROP_BASE =
	"fixed inset-0 bg-backdrop backdrop-blur-[2px] transition-opacity duration-200 ease-out data-[ending-style]:opacity-0 data-[ending-style]:transition-none motion-reduce:transition-none";

/** The palette backdrop on its `layer` class; `handoff` (the loading shell was showing) skips the fade-in so the swap doesn't flash. */
export function paletteBackdropClass(layer: string, handoff: boolean): string
{
	const base = `${BACKDROP_BASE} ${layer}`;
	return handoff ? base : `${base} data-[starting-style]:opacity-0`;
}

/**
 * Upstream's popup (`m8`) with its balanced top (`vk`): centred on a fixed 573.9px settled height, capped at 15vh
 * (sm) or 25vh (lg), so the card never jumps while the module, results or filters load. It hides on the closing
 * frame (`data-[ending-style]:hidden`); the exit copy draws the fade.
 */
const POPUP_BASE = `fixed left-1/2 -translate-x-1/2 top-[var(--cp-top)] w-[calc(100vw-2rem)] md:w-[calc(100vw-5rem)] max-w-2xl data-[ending-style]:hidden outline-none [--cp-inset:0px] [--cp-clearance:0px] [--cp-top:1rem] sm:[--cp-cap:15vh] lg:[--cp-cap:25vh] sm:[--cp-top:max(var(--cp-clearance),min(var(--cp-cap),max(calc(var(--cp-inset)+2rem),calc((100vh-var(--cp-settled-h)+var(--cp-inset))/2))))] ${PALETTE_RADIUS}`;

/** The palette popup on its `layer` class. */
export function palettePopupClass(layer: string): string
{
	return `${POPUP_BASE} ${layer}`;
}

/** Upstream `g7`: the settled height the balanced top centres on. */
export const PALETTE_POPUP_STYLE =
{
	"--cp-settled-h": "573.9px",
} as CSSProperties;
