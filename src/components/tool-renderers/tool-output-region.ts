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

/**
 * Upstream's default `Z` clamp (`lx`), masked: a 10-spacing scroll fade on both edges, dropped while focused or in
 * forced colors, and `--fade-top` publishing the top fade's depth (0 until content scrolls under it) for sticky rows
 * inside. Upstream's `--cds-scroll-fade-*` names are this repo's `--scroll-fade-*`.
 */
export const TOOL_OUTPUT_CLAMP =
	"max-h-[400px] overflow-y-auto scroll-fade-size-10 scroll-fade-y focus-visible:mask-none forced-colors:mask-none supports-[top:if(else:0px)]:[--fade-top:if(style(--scroll-fade-top:0px):0px;else:--spacing(10))] active:scroll-py-0";

/** Upstream's masked region inline style: no mask until the content overflows, else the scroll-fade-y mask. */
export const TOOL_OUTPUT_MASK =
{
	maskImage: "if(style(--scroll-fade-y-active: 0): none; else: revert-layer)",
} as const;
