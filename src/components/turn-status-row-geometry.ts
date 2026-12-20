import type React from "react";

/**
 * Upstream shared-frame `qe`: a TurnStatus row stretches across its column and pads by pad-xs, while its
 * margins pull that padding back out so the label sits on the AssistantMessage text inset and the row ends
 * at its text stop. `--cds-turn-status-hang` is dormant upstream (no caller passes `hangMark`).
 */
export const TURN_STATUS_ROW_GEOMETRY =
	"w-stretch px-xs ms-[calc(var(--cds-assistant-message-text-inset,0px)_-_var(--cds-outset-x,0px)_-_var(--cds-turn-status-hang,0px))] me-[calc(var(--cds-assistant-message-text-stop,0px)_-_var(--cds-outset-x,0px))]";

/** Upstream shared-frame `JG`: the outset the row geometry's margins subtract. */
export const TURN_STATUS_ROW_STYLE =
{
	"--cds-outset-x": "var(--cds-pad-xs)",
} as React.CSSProperties;

/**
 * Upstream shared-frame `gr`: a row pads its line box out to the control height, so it stands 24px at
 * compact, 32px at comfortable and 28px at comfortable under fizzy panels on a fine pointer.
 */
export const TURN_STATUS_ROW_PAD_Y = "py-[calc((var(--cds-h-control)_-_1lh)_/_2)]";

/** Upstream `IO`: a marked (busy) row eases a change of its start margin. */
export const TURN_STATUS_ROW_MARKED_MOTION =
	"transition-[margin-inline-start] duration-200 ease-out motion-reduce:transition-none";

const ROW_RING =
	"relative outline-none hide-focus-ring focus-visible:outline-hidden focus-visible:outline-offset-[-2px] focus-visible:before:pointer-events-none focus-visible:before:absolute focus-visible:before:inset-0 focus-visible:before:content-[''] focus-visible:before:rounded-[inherit] focus-visible:before:[box-shadow:inset_0_0_0_1px_var(--cds-fill-accent)] supports-[anchor-name:--a]:focus-visible:before:[inset-inline-end:max(0px,anchor(--cds-row-control_end,0px)_-_var(--cds-pad-xs))]";

/**
 * Upstream `.cds-row-stretch:focus-visible { anchor-name: --cds-row-control }`: a row's chevron names the anchor the
 * ring's end resolves against, only while its row has keyboard focus, so each focused row finds its own chevron.
 */
export const TURN_STATUS_ROW_CHEVRON_ANCHOR = "in-focus-visible:[anchor-name:--cds-row-control]";

/**
 * Upstream `gR`/`rf`'s TurnStatus row keyboard ring: a 1px inset --cds-fill-accent hairline in the density radius
 * (`rounded`: 6px compact, 8px comfortable), on the row's `::before` as upstream's stretched toggle paints it: it ends
 * pad-xs past the chevron carrying TURN_STATUS_ROW_CHEVRON_ANCHOR, or spans the row when none does. Under forced colors the transparent outline shows 2px inside the row,
 * where upstream's `[data-cds-row-toggle]:focus-visible:after` outline sits. The ring snaps on unfaded, as upstream's
 * stretched toggle and focused `div.cds-row-line` (transition `all 0s`); a marked row's margin ease owns `transition`.
 */
export const TURN_STATUS_ROW_FOCUS_RING = `rounded ${ROW_RING}`;

/**
 * Upstream TurnStatusStep's inset row button: the same ring in the cell's row radius (`--cds-row-radius`, 2px under the
 * density radius), unfaded like the row ring.
 */
export const TURN_STATUS_STEP_ROW_FOCUS = `rounded-[var(--cds-row-radius,var(--cds-radius))] ${ROW_RING}`;

/**
 * Upstream shared-9 `Cd`'s outer div: the open body sits 6px below its row and pads 4px under its card (8/6 comfortable).
 * Under 640px a marked body sits flush: the important `max-sm:!ps-0` beats the inline TURN_STATUS_MARKED_PANEL_STYLE indent.
 */
export const TURN_STATUS_PANEL_CLASS = "pt-sm pb-xs max-sm:!ps-0";

/**
 * Upstream `Cd` while its row leaves the marked state: the indent slides back to 0 over the mark slot's 400ms collapse,
 * on the same easing, and snaps under reduced motion.
 */
export const TURN_STATUS_PANEL_LEAVING_CLASS =
	"ps-0 transition-[padding-inline-start] duration-[400ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none";

/** Upstream `zR`: a marked row's body starts under its label, past the 20px mark and its 12px gap. */
export const TURN_STATUS_MARKED_PANEL_STYLE: React.CSSProperties =
{
	paddingInlineStart: "calc(var(--cds-assistant-message-text-inset,0px) + 20px + 12px)",
};

/** Upstream `Cd`'s card: one hairline-ringed card whose cells are divided, resetting the text inset for its rows. */
export const TURN_STATUS_CARD_CLASS =
	"[--cds-assistant-message-text-inset:0px] [--cds-assistant-message-text-stop:0px] flex min-w-0 flex-col divide-y overflow-y-clip rounded-card shadow-card-ring forced-colors:border forced-colors:border-solid forced-colors:border-[color:CanvasText]";

/**
 * Upstream `hm`, the cell `uZ` wraps each step in, applied to the card's children: a step list can render nothing
 * (an empty notice run) and a wrapper would leave an empty padded cell behind. The cell sets its rows' radius 2px under
 * the density radius.
 */
export const TURN_STATUS_CELLS_CLASS =
	"[&>*]:[--cds-row-radius:calc(var(--upstream-radius)_-_0.125rem)] [&>*]:min-w-0 [&>*]:px-[var(--cds-turn-status-card-pad-x,var(--cds-pad-md))] [&>*]:py-sm [&>*]:[--cds-assistant-message-text-inset:0px] [&>*]:[--cds-assistant-message-text-stop:0px]";
