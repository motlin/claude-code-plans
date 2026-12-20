/**
 * Upstream's `[data-cds=UserMessage]` column (`_w`): full width and pushed to the end, so the bubble, not the
 * column, carries the 85% cap and a short prompt keeps its text width. `gap-g5 comfortable:gap-g6` is upstream's
 * `gap-xs` (6px default, 8px comfortable).
 */
export const USER_MESSAGE_CLASS =
	"group/message-row flex w-full min-w-0 flex-col gap-g5 comfortable:gap-g6 font-sans [--cds-text-wrap-style:auto] ms-auto items-end";

/**
 * Upstream's UserMessage bubble: `cds-message-bubble group/bubble`, `ck` radius/padding,
 * `text-prose font-normal`, `gap-xs` (6px/8px) and the 85% `--cds-message-bubble-measure` cap, with no overflow clip
 * at rest (only a collapsed body clips). `cds-message-bubble` carries upstream's forced-colors outline;
 * `user-message-bubble` is a local hook for tests and styles, not an upstream class. Upstream's bubble has no
 * `*:ground-next` (its foldable body carries `ground-next` itself); local keeps it because the Show more button and
 * the non-truncated bubbles' children (command, image and auto rows) render straight into the bubble without it.
 */
function bubbleClass(ink: string, fill: string, groundFill: string): string
{
	return `user-message-bubble cds-message-bubble group/bubble relative flex min-w-0 flex-col gap-[6px] comfortable:gap-[8px] rounded-r7 comfortable:rounded-card px-3 py-2 comfortable:px-4 comfortable:py-3 text-prose font-normal break-words select-text ${ink} max-w-[85%] ${fill} ground-over ${groundFill} *:ground-next`;
}

/**
 * Every human prompt bubble: plain, slash command, waiting, sending, held, streaming and plan feedback. Upstream's
 * `ground-over ground-fill-neutral` with `ground-next` children, so focus rings inside inset in the bubble's colour.
 */
export const USER_BUBBLE_CLASS = bubbleClass("text-user-msg-text", "bg-user-msg-bg", "ground-fill-user-msg");

/** The automated rows (compaction summary, labeled hook output) swap the ink pair and the matching 8% ground. */
export const AUTO_BUBBLE_CLASS = bubbleClass("text-auto-msg-text", "bg-auto-msg-bg", "ground-fill-auto-msg");
