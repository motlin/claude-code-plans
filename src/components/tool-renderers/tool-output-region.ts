/**
 * Upstream's labelled tool-body scroll regions: a focusable named group so the
 * capped body can be scrolled from the keyboard and announced by screen readers.
 */
export const TOOL_OUTPUT_REGION =
{
	role: "group",
	"aria-label": "Tool output",
	tabIndex: 0,
} as const;

/** Upstream code card `ct`'s region: `X` with slot 'code' and label 'Code' (Read body, Write and Edit diffs). */
export const TOOL_CODE_REGION =
{
	...TOOL_OUTPUT_REGION,
	"aria-label": "Code",
} as const;

/** Upstream `ct`'s code tile in a card, ringed by `.epitaxy-diff`, when what it holds scrolls on its own. */
export const SELF_CLAMPED_CODE_TILE_CLASS = "epitaxy-diff epitaxy-code-card rounded-lg overflow-clip";

/**
 * Upstream `ct`'s scrolling code tile: the same tile under `X`'s default clamp, unmasked, in its own stacking context
 * with a 10-spacing bottom scroll padding.
 */
export const CODE_TILE_CLASS = `max-h-[400px] overflow-y-auto scroll-fade-size-10 active:scroll-py-0 ${SELF_CLAMPED_CODE_TILE_CLASS} isolate scroll-pb-10`;

/**
 * Upstream `X`'s mask classes, appended to any clamp it is given: the scroll fade on both edges, dropped while focused
 * or in forced colors, and `--fade-top` publishing the top fade's depth (0 until content scrolls under it) for sticky
 * rows inside. Upstream's `--cds-scroll-fade-*` names are this repo's `--scroll-fade-*`.
 */
function maskedClamp(clamp: string): string
{
	return `${clamp} scroll-fade-y focus-visible:mask-none forced-colors:mask-none supports-[top:if(else:0px)]:[--fade-top:if(style(--scroll-fade-top:0px):0px;else:--spacing(10))] active:scroll-py-0`;
}

/** Upstream's default `X` clamp (`lx`), masked, with its 10-spacing fade depth. */
export const TOOL_OUTPUT_CLAMP = maskedClamp("max-h-[400px] overflow-y-auto scroll-fade-size-10");

/** Upstream's 'Tool call input' region (`X` with clamp `max-h-40 overflow-y-auto`), masked at the default fade depth. */
export const TOOL_CALL_INPUT_CLAMP = maskedClamp("max-h-40 overflow-y-auto");

/** Upstream `my`'s side clamp: one side of a too-large edit, masked at the default fade depth with no top fade. */
export const TOO_LARGE_SIDE_CLAMP = `${maskedClamp("max-h-[200px] overflow-y-auto")} scroll-fade-hide-top`;

/** Upstream's masked region inline style: no mask until the content overflows, else the scroll-fade-y mask. */
export const TOOL_OUTPUT_MASK =
{
	maskImage: "if(style(--scroll-fade-y-active: 0): none; else: revert-layer)",
} as const;
