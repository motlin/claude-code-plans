/**
 * The composer's class tokens, kept in a module of their own so the hard-load fallback
 * (app-shell-fallback.tsx) paints the same boxes without pulling the composer into the shell bundle.
 */

/** The prompt card. */
export const COMPOSER_CARD_CLASS =
	"relative z-[1] flex cursor-text flex-col gap-y-1.5 comfortable:gap-y-2 rounded-composer bg-surface-3 p-2 shadow-[var(--composer-shadow-idle)] transition-shadow focus-within:shadow-[var(--composer-shadow-focus)]";

/**
 * The editor row: the text clears the absolute 28px Add and Send by upstream's cluster gap (6px; 8px at
 * comfortable, `compact:pe-1.5 comfortable:pe-2` / `ps-2`), counting the editor's own 4px start pad.
 */
export const COMPOSER_EDITOR_ROW_CLASS = "relative pr-[30px] pl-[30px] comfortable:pr-[32px] comfortable:pl-[32px]";

/**
 * Upstream's large composer row (`data-composer-size="lg"` on the home draft): the editor fills the card's width, its
 * text 16px in (the card's 8px, this row's 4px, the editor's own 4px), over a 2px gap (`data-tall`
 * `--box-rows-gap:2`) and the 28px actions row where the absolute Add and Send sit, 103px in all.
 */
export const COMPOSER_EDITOR_ROW_LG_CLASS = "relative pl-1 pb-[30px]";

/**
 * The prompt's type: Transcript text size via `--prompt-text-size` / `--prompt-line-height` (upstream's
 * `--cmp-font-size` / `--cmp-line-height`), switched to the comfortable pair inside a comfortable scope. The
 * `--upstream-*-body` overrides keep the coarse-pointer text-entry floor (globals.css) on the prompt size too. The
 * loading skeleton's placeholder shares it, so its line, and the large editor's floor, match the live editor's. The
 * fallbacks are the default settings' values (`appearanceCssVars`), since SettingsProvider sets the vars on `<html>`
 * only after hydration.
 */
export const PROMPT_TEXT_CLASS =
	"font-sans comfortable:[--prompt-text-size:var(--prompt-comfortable-text-size,0.9375rem)] comfortable:[--prompt-line-height:var(--prompt-comfortable-line-height,1.3125rem)] text-[length:var(--prompt-text-size,14px)] leading-[var(--prompt-line-height,20px)] [--upstream-text-body:var(--prompt-text-size,14px)] [--upstream-leading-body:var(--prompt-line-height,20px)]";

/**
 * The large composer's editor floor (`data-tall` `--least`: `h-control + leading + box-roomier`, 8px roomier at lg):
 * 28px plus a line plus 8px, 57px at the comfortable 21px leading.
 */
export const COMPOSER_TALL_EDITOR_CLASS = "min-h-[calc(36px+var(--prompt-line-height,20px))]";

/**
 * Upstream's ChatComposerChin (`rp`) under the card: the `@container` the chin's width queries measure. Its 8px pads,
 * cancelled by equal negative margins, keep focus rings clear of `overflow-clip`; the session chin's own
 * `-mt-1.5 -mb-2.5 md:-my-2` then nets it to the row's margin plus its 24px.
 */
export const COMPOSER_CHIN_FRAME_CLASS =
	"relative z-0 overflow-clip px-2 -mx-2 pt-2 pb-2 -mt-1.5 -mb-2.5 md:-my-2 @container";

/** The frame's collapse grid (rp `k`): it animates its one row between `1fr` (open) and `0fr` (closed). */
export const COMPOSER_CHIN_GRID_CLASS =
	"grid grid-cols-[minmax(0,1fr)] transition-[grid-template-rows] duration-[280ms] ease-[cubic-bezier(0.165,0.84,0.44,1)] motion-reduce:transition-none";

/** The frame's slide (rp `N`): it fades and lifts the row as the grid collapses. */
export const COMPOSER_CHIN_SLIDE_CLASS =
	"min-h-0 transition-[opacity,translate] duration-[280ms] ease-[cubic-bezier(0.165,0.84,0.44,1)] motion-reduce:transition-none";

/**
 * The chin row (rp `H`, `data-size="xs" data-touch-size`): 8px under the card at every density, its inline pads
 * drawn in by the touch grow (globals.css), regular-weight footnote type, and caption-sized text in a chin of 25rem or less. Its xs scope (globals.css
 * [data-size="xs"]) sets the body and caption type on the xs scale, so the 13px/20px body sits on the trailing wrapper.
 */
export const COMPOSER_CHIN_ROW_CLASS =
	"flex min-h-6 items-center gap-0 mt-2 ps-[calc(var(--cmp-chin-start)_-_var(--cmp-chin-touch-grow,0px))] pe-[calc(var(--cmp-chin-end)_-_var(--cmp-chin-touch-grow,0px))] [--cmp-chin-start:8px] [--cmp-chin-end:10px] [--cmp-chin-row-h:1.5rem] text-footnote font-normal text-secondary @max-[25rem]:text-caption";

/** The chin's leading slot wrapper. */
export const COMPOSER_CHIN_LEADING_CLASS = "flex items-center self-start";

/** Upstream's 24px spacer in the leading slot, which leaves under a floated box. */
export const CHIN_LEADING_SPACER_CLASS = "block h-6 in-data-box-over:hidden";

/** The chin's trailing slot wrapper (upstream `my`): it scales the body type to 13px/20px through the variables. */
export const COMPOSER_CHIN_TRAILING_CLASS =
	"ms-auto flex min-w-0 items-center gap-1 ps-2 [--upstream-text-body:calc(0.8125rem*var(--cds-rem-scale,1))] [--upstream-leading-body:calc(1.25rem*var(--cds-rem-scale,1))] [--cds-pad-md:calc(0.375rem*var(--cds-rem-scale,1))]";

/** A leading-less chin's narrow-container pads (upstream `gj` on the row, `d0` on the trailing wrapper). */
export const CHIN_LEADING_LESS_ROW_CLASS = "@max-[24rem]:px-0";
export const CHIN_LEADING_LESS_TRAILING_CLASS =
	"@max-[24rem]:ps-0 @max-[24rem]:[&_:is([data-cds=Button],[data-cds=ModelSelector])]:px-1";

/**
 * Upstream re-inks the chin buttons' `--cds-text-secondary` to `--cds-fizzy-lake-color-control-ink` under fizzy color
 * (`text-secondary-control`: secondary with color off) at the control weight.
 */
export const CHIN_BUTTON_CLASS =
	"flex h-[var(--cmp-chin-control-h,1.5rem)] min-w-0 items-center justify-center rounded-[var(--cmp-chin-control-radius,var(--radius-r4))] text-body text-secondary-control font-control-regular transition-colors hover:bg-fill-ghost-hover hover:text-primary aria-expanded:bg-fill-ghost-hover hide-focus-ring focus-visible:outline-hidden focus-visible:shadow-focus";

/**
 * Upstream's footer pills: 24px tall at both densities, the radius 5px → 6px at comfortable. The environment bar
 * row overrides the height, pad and radius through the `--cmp-chin-control-*` variables (upstream's lg chin).
 */
export const CHIN_TRIGGER_CLASS = `${CHIN_BUTTON_CLASS} truncate px-[var(--cmp-chin-control-px,0.375rem)] comfortable:rounded-[var(--cmp-chin-control-radius,var(--radius-r5))]`;

/**
 * The session chin's "pill" model trigger (`data-collapse="name"`): the name truncates first, down to 1.5rem, in a
 * baseline row that clips, and the effort tail is muted ink (upstream `text-muted`) that never hides.
 */
export const CHIN_MODEL_LABEL_CLASS = "flex min-w-0 items-baseline overflow-hidden";
export const CHIN_MODEL_NAME_CLASS = "min-w-6 truncate";
export const CHIN_EFFORT_LABEL_CLASS = "shrink-0 whitespace-pre text-ink-muted ms-1";

/**
 * The new-session bar's model trigger (upstream `renderTrigger`): a one-line name that keeps at least 10ch, and the
 * effort tail in `text-muted-as-secondary` (the muted ink, secondary under fizzy color).
 */
export const BAR_MODEL_LABEL_CLASS = "flex min-w-0 items-center gap-1";
export const BAR_MODEL_NAME_CLASS =
	"text-start whitespace-nowrap supports-[min-width:calc-size(auto,size)]:line-clamp-1 supports-[min-width:calc-size(auto,size)]:break-all supports-[min-width:calc-size(auto,size)]:whitespace-normal supports-[min-width:calc-size(auto,size)]:min-w-[calc-size(max-content,min(size,10ch))]";
export const BAR_EFFORT_LABEL_CLASS = "shrink-0 whitespace-pre text-muted-as-secondary";

/** Upstream's trailing chin group: the model with the mode chip, then the ring, in one max-content grid. */
export const CHIN_PICKERS_CLASS =
	"grid min-w-0 grid-flow-col auto-cols-[minmax(0,max-content)] items-center gap-1 compact:me-1";

/**
 * The session chin's model and mode chip pair (upstream's `u` and `p`), only while a chip shows: the picker gives way
 * first, down to 3.5rem.
 */
export const CHIN_CHIP_PAIR_CLASS = "flex min-w-0 items-center gap-1";
export const CHIN_CHIP_PAIR_MODEL_CLASS =
	"flex min-w-14 shrink-[99999] items-center justify-end gap-1 empty:hidden in-data-box-over:min-w-0";

/** The home bar's wrapper around the mode chip, which keeps at least 3.5rem. */
export const ENVIRONMENT_CHIP_CLASS = "grid grid-cols-[minmax(3.5rem,max-content)]";

/** The mode chip's box (upstream `composer-mode-chip`). */
export const MODE_CHIP_CLASS = "flex h-control min-w-0 items-center rounded bg-alpha-1";
/** The mode's name in the chip; its ink, and its end pad when no X follows, are the caller's. */
export const MODE_CHIP_LABEL_CLASS = "cursor-default truncate ps-md text-body font-control-regular";

/** Upstream's tucked mode trigger: out of sight and out of the row, but laid out, so its menu has an anchor. */
export const TUCKED_MODE_CLASS = "pointer-events-none invisible absolute flex w-6";

/** The usage ring's wrapper (upstream `span.flex.shrink-0.ms-px`). */
export const USAGE_RING_WRAPPER_CLASS = "flex shrink-0 ms-px";

/** The usage ring's 24px square button. */
export const USAGE_RING_CLASS = `${CHIN_BUTTON_CLASS} aspect-square comfortable:rounded-[var(--cmp-chin-control-radius,var(--radius-r5))]`;

/** The card's 28px + button (pinned by `.epitaxy-prompt`), at upstream's 6px control radius, 8px at comfortable. */
export const ADD_BUTTON_CLASS = `cds-reset group/btn ${CHIN_BUTTON_CLASS.replace("h-[var(--cmp-chin-control-h,1.5rem)]", "size-7").replace("rounded-[var(--cmp-chin-control-radius,var(--radius-r4))]", "rounded-r5")} comfortable:rounded-r6`;

/** Upstream's chin icon ink (shared-33 `p`): control ink, primary on button hover, accent (local `text-upstream-accent`) while pressed. */
export const CHIN_ICON_INK_CLASS =
	"text-secondary-control group-hover/btn:text-primary group-aria-pressed/btn:text-upstream-accent group-hover/btn:group-aria-pressed/btn:text-upstream-accent";

/** The home composer's environment bar, which takes the chin's place under the card. */
export const ENVIRONMENT_BAR_CLASS = "@container flex w-full min-w-0 flex-col mt-2 pt-0.5 -mb-0.5 md:pt-0 md:mb-0";

/** The bar's trailing pickers group: model, then the mode chip, then the ring, pushed to the end. */
export const ENVIRONMENT_PICKERS_CLASS = "flex grow items-center justify-end gap-x-1";

/** Each bar control's surface slot (upstream's `rounded bg-[var(--epitaxy-transcript-surface,var(--cds-surface-1))]`). */
export const ENVIRONMENT_SLOT_CLASS =
	"flex empty:hidden rounded bg-[var(--epitaxy-transcript-surface,var(--color-surface-1))]";

/**
 * The environment bar's row: the place controls, then the chin's mode, model and ring, as upstream's lg
 * ChatComposerChin (`size==="lg"`: sm controls, `text-body`): 28px pills with 9px pads, 8px radius and 14px/20px type.
 * Upstream (`environment-bar-row` with shared-41 `my`) scales the control height, pad and body type through variables (`--cds-font-size-body`/`--cds-leading-body` are
 * local `--upstream-text-body`/`--upstream-leading-body`) for children set in text-body. The row's own
 * `text-body text-secondary` is local: the chin triggers it shares with the session chin inherit their size and ink.
 */
export const ENVIRONMENT_BAR_ROW_CLASS =
	"flex min-h-7 w-full min-w-0 items-center gap-x-1 gap-y-1.5 @max-[28.75rem]:flex-wrap px-2.5 text-body text-secondary [--cds-h-control:var(--cds-h-control--sm)] [--cds-pad-md:calc(0.375rem*var(--cds-rem-scale,1))] [--upstream-text-body:calc(0.875rem*var(--cds-rem-scale,1))] [--upstream-leading-body:calc(1.25rem*var(--cds-rem-scale,1))] [--cmp-chin-control-h:var(--cds-h-control--sm)] [--cmp-chin-control-px:9px] [--cmp-chin-control-radius:var(--radius-r6)] comfortable:[&_button]:rounded-r6";

/** Upstream's bar chip slot surface (`rounded ${w}`); the local surface token stands in for `--cds-surface-1`. */
const ENVIRONMENT_BAR_SLOT_CLASS = "rounded bg-[var(--epitaxy-transcript-surface,var(--color-surface-1))]";

/** The bar's chips group (place, worktree toggle), a line of its own when the bar is narrow. */
export const ENVIRONMENT_BAR_CHIPS_CLASS = "flex items-center gap-1 @max-[28.75rem]:basis-full";

/** The place chip's slot (`environment-bar-place`), which gives way before the others. */
export const ENVIRONMENT_BAR_PLACE_SLOT_CLASS = `flex shrink ${ENVIRONMENT_BAR_SLOT_CLASS}`;

/** The worktree toggle's slot, which never shrinks (upstream gives it no testid). */
export const ENVIRONMENT_BAR_WORKTREE_SLOT_CLASS = `flex shrink-0 ${ENVIRONMENT_BAR_SLOT_CLASS}`;

/** Upstream's environment-bar line (shared-33 `t5`), plus `text-danger` (blocking) or `text-muted-as-secondary`. */
export const ENVIRONMENT_BAR_LINE_CLASS = "pointer-events-none absolute inset-x-0 bottom-1.5 px-4 text-footnote";

/**
 * The line's zero-height host just above the home composer card (upstream `wT`). Local adaptation: the home dock
 * is not upstream's gapped flex column, so upstream's `-mb-1.5 compact:-mb-1.5 comfortable:-mb-2` (which cancels
 * the dock gap) would pull the card up here, and is left out.
 */
export const ENVIRONMENT_BAR_LINE_HOST_CLASS = "relative h-0";

/** The line's note span, when the custom-group note takes the line. */
export const ENVIRONMENT_BAR_NOTE_CLASS = "flex min-w-0 items-baseline gap-1.5 whitespace-nowrap";

/** Upstream's environment-bar place button: a 28px ghost control (the row's variables) with a 16px icon, its label gap 8px at comfortable. */
export const PLACE_CHIP_CLASS =
	"flex h-[var(--cmp-chin-control-h,1.5rem)] shrink items-center gap-1 comfortable:gap-2 rounded-[var(--cmp-chin-control-radius,var(--radius-r6))] px-[var(--cmp-chin-control-px,0.375rem)] text-body text-secondary-control font-control-regular transition-colors hover:bg-fill-ghost-hover hover:text-primary hide-focus-ring focus-visible:outline-hidden focus-visible:shadow-focus";

/**
 * The expanded place chip's label wrapper (upstream's `flex min-w-0 max-w-64 items-center gap-xs`): it caps the
 * label at 16rem and lets it shrink.
 */
export const PLACE_CHIP_LABEL_WRAPPER_CLASS = "flex min-w-0 max-w-64 items-center gap-xs";

/**
 * The place chip's label (upstream's `qq`): one clamped line that stops shrinking at 5ch (or its own width when
 * shorter), so a narrow bar overflows and collapses the chip to its icon instead of truncating the label away.
 */
export const PLACE_CHIP_LABEL_CLASS =
	"line-clamp-1 min-w-[5ch] text-start break-all whitespace-normal supports-[min-width:calc-size(auto,size)]:min-w-[calc-size(max-content,min(size,5ch))]";

/**
 * Upstream's `composer-row-facts` group between the chin's leading spacer and its pickers. A `data-mode-chip` marker
 * after it tightens the row, and under a floated box it is an invisible 24px slot.
 */
export const ROW_FACTS_CLASS =
	"group/facts flex max-w-max grow-[1000] basis-0 items-center gap-1 @max-[30rem]:has-[~[data-mode-chip]]:gap-0 ms-0.5 touch:ms-1 in-data-box-over:pointer-events-none in-data-box-over:invisible in-data-box-over:absolute in-data-box-over:flex in-data-box-over:w-6";

/** A fact with a menu: the chin's ghost trigger, start-aligned. */
export const ROW_FACT_BUTTON_CLASS = `group/btn ${CHIN_TRIGGER_CLASS} shrink text-start`;
export const ROW_FACT_BUTTON_WORDS_CLASS = "ms-1.5 flex min-w-0 max-w-48 items-center gap-xs";

/** A fact with nothing to offer: plain secondary text in the trigger's box. */
export const ROW_FACT_PLAIN_CLASS =
	"inline-flex h-[var(--cmp-chin-control-h,1.5rem)] shrink cursor-default items-center gap-2.5 px-[var(--cmp-chin-control-px,0.375rem)] text-body font-control-regular text-secondary";
export const ROW_FACT_PLAIN_WORDS_CLASS = "relative flex max-w-48 overflow-hidden";

/** The fallback shell's stand-in for the facts it can't know yet: a fact's height, without width. */
export const ROW_FACT_RESERVED_CLASS = "block h-[var(--cmp-chin-control-h,1.5rem)]";

/** The folder's and branch's words: at most 8rem in a chin below 32rem, icon only below 24rem (30rem beside a mode chip). */
export const ROW_FACT_NAMED_WIDTH_CLASS =
	"@max-lg:max-w-32 @max-sm:sr-only @max-[30rem]:group-has-[~[data-mode-chip]]/facts:sr-only";
/** The place's words give way to a real branch name first. */
export const ROW_FACT_PLACE_BESIDE_BRANCH_WIDTH_CLASS = "@max-lg:sr-only";
export const ROW_FACT_PLACE_WIDTH_CLASS = "@max-[25rem]:sr-only @max-lg:group-has-[~[data-mode-chip]]/facts:sr-only";
/** A branch name Claude made up never shows its words. */
export const ROW_FACT_MADE_UP_BRANCH_CLASS = "sr-only!";
