/** Upstream `Ga`'s gap above the pinned prompt copy, and the height of the fade below it. */
export const PINNED_PROMPT_PAD = 20;

/** Upstream `de`: the prompt's lines the copy leaves room for, padding included. */
const ROOM_LINES = 4.142857142857142;
/** Upstream `de`: the copy may cover at most this share of the usable height. */
const MAX_COVERED_SHARE = 0.4;

/** Upstream `Da`: the copy holds at most this many characters. */
const MAX_COPY_CHARS = 1200;
const LEADING_FENCES = /^(?:```[^\n]*\n[\s\S]*?\n```[^\S\n]*(?:\n\s*|$))+/;

/**
 * Upstream c0b85942d `Da`: a prompt as its pinned copy shows it, from its first prose on and without blank lines, or
 * null when it has no words. A prompt that is all code shows the code.
 */
export function pinnedPromptText(text: string): string | null
{
	const trimmed = text.trim();
	const prose = trimmed.replace(LEADING_FENCES, "") || trimmed;
	return prose === "" ? null : prose.replace(/\n\s*\n/g, "\n").slice(0, MAX_COPY_CHARS);
}

/**
 * Upstream caf306320 `de`: the height reserved below the top gap for the pinned
 * prompt, or 0 on touch and in panes too short to spare it.
 */
export function pinnedPromptRoom({
	lineHeight,
	usableHeight,
	coarse,
}: {
	lineHeight: number;
	usableHeight: number;
	coarse: boolean;
}): number
{
	if (coarse) return 0;
	const room = Math.ceil(ROOM_LINES * lineHeight + PINNED_PROMPT_PAD);
	return PINNED_PROMPT_PAD + room <= usableHeight * MAX_COVERED_SHARE ? room : 0;
}

/**
 * Upstream c0b85942d `Ga`: the entry index of the prompt that opened the turn being
 * read, and of the prompt that follows it. `prompts` is ascending; the anchor is the
 * first entry reaching below the pinned line, and counts as passed only when its own
 * bubble is partly above that line.
 */
export function pinnedTurnPrompt({
	prompts,
	anchorIndex,
	anchorBubblePartlyAbove,
	opensTurn,
}: {
	prompts: readonly number[];
	anchorIndex: number;
	anchorBubblePartlyAbove: boolean;
	opensTurn: (index: number) => boolean;
}):
{
	pinned?: number;
	next?: number;
}
{
	const isPassed = (index: number) => index < anchorIndex || (anchorBubblePartlyAbove && index === anchorIndex);
	const pinned = prompts.findLast((index) => isPassed(index) && opensTurn(index));
	const next = prompts.find((index) => !isPassed(index));
	return {
		...(pinned !== undefined &&
		{
			pinned,
		}),
		...(next !== undefined &&
		{
			next,
		}),
	};
}

/**
 * Upstream c0b85942d `Ha`: how far the next prompt pushes the pinned copy up, and
 * whether the copy shows. It waits until the real bubble has slid under it, so the
 * hand-off is seamless.
 */
export function pinnedCopyVisible({
	top,
	height,
	nextTop,
	bubbleEnd,
	isFree,
}: {
	top: number;
	height: number;
	nextTop: number;
	bubbleEnd: number;
	isFree: boolean;
}):
{
	visible: boolean;
	shift: number;
}
{
	const bottom = top + height;
	const shift = Math.min(0, nextTop - bottom);
	const visible = isFree && shift > 1 - height + PINNED_PROMPT_PAD && bubbleEnd <= bottom - PINNED_PROMPT_PAD + 1;
	return {
		visible,
		shift,
	};
}
