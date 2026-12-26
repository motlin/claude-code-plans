/**
 * Upstream `y0` (shared-31): IntersectionObservers on the transcript end sentinel decide whether the jump-to-latest
 * control and the bottom fade show. Each root margin is measured from the top of the overlay (the composer dock) that
 * covers the scroller's bottom, and neither shows while the transcript follows the end.
 */

/** The end sentinel, found by its test id (upstream holds it in `sentinelRef`; the dock sits outside the transcript). */
export const TRANSCRIPT_END_SELECTOR = '[data-testid="transcript-end-sentinel"]';

/** The transcript's cards block, where the inline approval cards come and go (upstream's `cardsRef`). */
export const TRANSCRIPT_CARDS_SELECTOR = "[data-transcript-cards]";

const INLINE_SLOT = "[data-inline-approval-slot]";
const INLINE_CARD_ACTIONS = `${INLINE_SLOT} .epitaxy-approval-card:not(.epitaxy-question-card) > :last-child, ${INLINE_SLOT} .epitaxy-question-answers`;
const INLINE_CARD_ROOT = `${INLINE_SLOT} [data-approval-card-root]`;

/** The transcript's follow state ("true" while it follows the end), read by the jump control outside it. */
export const TRANSCRIPT_FOLLOWING_ATTR = "data-transcript-following";

/**
 * Set beside the follow state when the Focus view rests at an answer, or a turn finishes while the reader is not
 * following it (upstream `iX`'s `F`). The jump control then shows nearer the end than usual. Its value is the
 * `scrollTop` it was set at, or empty once the reader has pressed something since.
 */
export const JUMP_NEAR_END_ATTR = "data-jump-near-end";

/** Upstream's fade margin: the end is more than 8px below the overlay top. */
const BOTTOM_FADE_MARGIN_PX = 8;

/** Upstream's jump margin: the end is more than 200px below the overlay top. */
export const JUMP_CONTROL_MARGIN_PX = 200;

/** Upstream's jump margin while `JUMP_NEAR_END_ATTR` is set (shared-903 `rd`). */
export const JUMP_NEAR_END_MARGIN_PX = 48;

export interface TranscriptEndState
{
	following: boolean;
	showJumpControl: boolean;
	showBottomFade: boolean;
}

/**
 * Upstream `pLc`: the waiting inline card's actions. With several cards, or a card whose actions row isn't marked, it is
 * the slot that holds them.
 */
export function findCardActions(root: Element): Element | null
{
	const [actions, ...others] = root.querySelectorAll(INLINE_CARD_ACTIONS);
	if (actions !== undefined && others.length === 0) return actions;
	return root.querySelector(INLINE_CARD_ROOT)?.closest(INLINE_SLOT) ?? null;
}

/**
 * Upstream `iX`'s rule for the jump control. While a card waits in the transcript, its actions decide: the control stays
 * hidden while they are in view, however far the end is, and shows from the 8px margin once they are not.
 */
export function jumpControlShown({
	end,
	cardActions,
}: {
	end: TranscriptEndState;
	/** The same measure taken on the waiting card's actions; null without a card. */
	cardActions: TranscriptEndState | null;
}): boolean
{
	return cardActions === null ? end.showJumpControl : cardActions.showBottomFade && end.showBottomFade;
}

function transcriptEndState(following: boolean, withinFade: boolean, withinJump: boolean): TranscriptEndState
{
	return {
		following,
		showJumpControl: !following && !withinJump,
		showBottomFade: !following && !withinFade,
	};
}

export function observeTranscriptEnd({
	scroller,
	sentinel,
	overlay,
	isFollowing,
	nearEndHost,
	onChange,
}: {
	scroller: Element;
	sentinel: Element;
	overlay: Element | null;
	isFollowing: () => boolean;
	/** The element that carries `JUMP_NEAR_END_ATTR`. */
	nearEndHost: () => Element | null;
	onChange: (state: TranscriptEndState) => void;
}):
{
	refresh: () => void;
	disconnect: () => void;
}
{
	let withinFade = true;
	let withinJump = true;
	let withinNearEnd: boolean | undefined;
	let last = transcriptEndState(isFollowing(), withinFade, withinJump);
	const refresh = () =>
	{
		const nearEnd = withinNearEnd === false && nearEndHost()?.hasAttribute(JUMP_NEAR_END_ATTR) === true;
		const next = transcriptEndState(isFollowing(), withinFade, withinJump && !nearEnd);
		if (
			next.following === last.following &&
			next.showJumpControl === last.showJumpControl &&
			next.showBottomFade === last.showBottomFade
		)
			return;
		last = next;
		onChange(next);
	};
	let observers: IntersectionObserver[] = [];
	let overlayHeight: number | undefined;
	const watch = (margin: number, update: (within: boolean) => void) =>
	{
		const observer = new IntersectionObserver(
			(entries) =>
			{
				const entry = entries.at(-1);
				if (entry === undefined) return;
				update(entry.isIntersecting);
				refresh();
			},
			{
				root: scroller,
				rootMargin: `0px 0px ${margin - (overlayHeight ?? 0)}px 0px`,
			},
		);
		observer.observe(sentinel);
		return observer;
	};
	const build = () =>
	{
		const height = overlay?.getBoundingClientRect().height ?? 0;
		if (height === overlayHeight) return;
		overlayHeight = height;
		for (const observer of observers) observer.disconnect();
		observers = [
			watch(BOTTOM_FADE_MARGIN_PX, (within) =>
			{
				withinFade = within;
			}),
			watch(JUMP_CONTROL_MARGIN_PX, (within) =>
			{
				withinJump = within;
			}),
			watch(JUMP_NEAR_END_MARGIN_PX, (within) =>
			{
				const crossed = withinNearEnd !== undefined && within !== withinNearEnd;
				withinNearEnd = within;
				// Growth past the margin keeps the mark. Coming near the end, or leaving it by scrolling, drops it.
				const host = nearEndHost();
				if (crossed && (within || host?.getAttribute(JUMP_NEAR_END_ATTR) !== String(scroller.scrollTop)))
					host?.removeAttribute(JUMP_NEAR_END_ATTR);
			}),
		];
	};
	build();
	const resizeObserver = new ResizeObserver(build);
	if (overlay !== null) resizeObserver.observe(overlay);
	return {
		refresh,
		disconnect: () =>
		{
			resizeObserver.disconnect();
			for (const observer of observers) observer.disconnect();
			observers = [];
		},
	};
}
