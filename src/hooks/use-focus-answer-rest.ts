import {useEffect, useEffectEvent, useRef, type RefObject} from "react";
import
{
	answerBoundary,
	answerFits,
	isNewBoundary,
	restDecision,
	restOffset,
	type AnswerItem,
	type HeldBoundary,
} from "../lib/focus-answer-rest";
import {WAITING_CARD_SELECTOR} from "../lib/question-landing";
import {TOUCH_QUERY} from "../lib/touch-reveal";

/** The transcript's follow state, as the effect that owns it shares it. */
export interface FollowPin
{
	scroller: Element;
	/** The scroller, or the window when the document scrolls. */
	scrollEventTarget: EventTarget;
	isPinned: () => boolean;
	/** When a press or key on a transcript row last released follow, on the `performance.now()` clock. */
	lastHoldAt: () => number;
	/** Where the scroller's visible box starts, and how far it is scrolled. */
	measure: () =>
	{
		top: number;
		scrollTop: number;
		scrollHeight: number;
		distanceToEnd: number;
	};
	/** Stops following and scrolls there, even when that is close enough to the end to follow again. */
	restAt: (scrollTop: number) => void;
	/** Scrolls to the end and follows it. */
	followEnd: () => void;
	/** Lets the jump control show nearer the end than usual, until the reader leaves this place. */
	markJumpNearEnd: () => void;
}

/** One item of the live turn, and the transcript entry that draws it. */
export interface DrawnAnswerItem extends AnswerItem
{
	entryIndex: number;
}

/** Where the view parked itself, to tell later whether the reader has moved on (upstream `ga`'s `u`). */
interface Rest
{
	element: Element;
	entryKey: string;
	/** The answer's distance below the scroller's top. */
	offset: number;
	scrollTop: number;
	scrollHeight: number;
	activeElement: Element | null;
	at: number;
	/** Whether the turn has gone on past the answer since. */
	continued: boolean;
	/** Stops watching for what ends the rest. */
	stop: () => void;
}

/** Closer to the end than this, the view is at the end rather than at rest. */
const END_TOLERANCE_PIXELS = 2;

/** A rest that moved less than this is still where the view parked it. */
export const REST_DRIFT_PIXELS = 2;

/** Upstream's event on the scroller: a send left the reader where they were, so the rest no longer applies. */
export const FOCUS_PLACE_KEPT_EVENT = "code-place-kept";

function entryRow(scroller: Element, entryIndex: number): Element | null
{
	return scroller.querySelector(`[data-transcript-entry-index="${entryIndex}"]`);
}

function isExpanded(row: Element | null): boolean
{
	return row?.querySelector("[data-cds-row-toggle]")?.getAttribute("aria-expanded") === "true";
}

function cardScope(scroller: Element): Element
{
	return scroller.closest("[data-session-tile]") ?? scroller;
}

/** Whether a question or permission card is waiting in the scroller's session. */
export function isCardDrawn(scroller: Element): boolean
{
	return cardScope(scroller).querySelector(WAITING_CARD_SELECTOR) !== null;
}

function hasSelectionInside(scroller: Element): boolean
{
	const selection = getSelection();
	return selection !== null && !selection.isCollapsed && scroller.contains(selection.anchorNode);
}

/** Upstream `ga`'s skip conditions: the reader cannot see the transcript, or is busy with something in it. */
function mustNotRest(scroller: Element): boolean
{
	return (
		// jsdom lacks checkVisibility.
		(typeof scroller.checkVisibility === "function" &&
			!scroller.checkVisibility(
				{
					visibilityProperty: true,
				},
			)) ||
		window.matchMedia(TOUCH_QUERY).matches ||
		scroller.querySelector(":focus-visible") !== null ||
		isCardDrawn(scroller)
	);
}

/**
 * Upstream c0b85942d `ga`: when a live turn's work turns into its answer, the view keeps following the end only while
 * the answer's first line stays below the pinned prompt. Otherwise it stops there, with that line right under the prompt.
 * A reader who is watching keeps that place. One who is away gets follow back when something newer needs them.
 */
export function useFocusAnswerRest({
	items,
	promptIndex,
	responding,
	pinRef,
}: {
	/** What the turn drew after its last prompt. */
	items: readonly DrawnAnswerItem[];
	/** The entry of that prompt, or -1 when it is not loaded. */
	promptIndex: number;
	responding: boolean;
	pinRef: RefObject<FollowPin | undefined>;
}): void
{
	const previousRef = useRef<readonly DrawnAnswerItem[]>([]);
	const heldRef = useRef<HeldBoundary>(undefined);
	const restRef = useRef<Rest>(undefined);
	// A finished transcript that was opened cold never rests.
	const hasRespondedRef = useRef(false);

	const endRest = () =>
	{
		restRef.current?.stop();
		restRef.current = undefined;
	};

	/** Upstream `f`: the view is still parked, and nobody is reading it. */
	const mayRefollow = (pin: FollowPin) =>
		restRef.current !== undefined &&
		!pin.isPinned() &&
		pin.lastHoldAt() < restRef.current.at &&
		!document.hasFocus() &&
		!hasSelectionInside(pin.scroller);

	const refollow = (pin: FollowPin) =>
	{
		endRest();
		pin.followEnd();
	};

	/** Watches for the reader moving on, and for a card that needs them. Returns how to stop. */
	const watchRest = (pin: FollowPin) =>
	{
		const {scroller} = pin;
		const controller = new AbortController();
		const options =
		{
			passive: true,
			signal: controller.signal,
		};
		pin.scrollEventTarget.addEventListener(
			"scroll",
			() =>
			{
				const rest = restRef.current;
				if (rest === undefined) return;
				const {top, scrollTop, distanceToEnd} = pin.measure();
				const drift = rest.element.isConnected
					? rest.element.getBoundingClientRect().top - top - rest.offset
					: scrollTop - rest.scrollTop;
				if (Math.abs(drift) < REST_DRIFT_PIXELS) return;
				if (distanceToEnd <= END_TOLERANCE_PIXELS && mayRefollow(pin)) refollow(pin);
				else endRest();
			},
			options,
		);
		scroller.addEventListener(FOCUS_PLACE_KEPT_EVENT, endRest, options);
		scroller.addEventListener(
			"focusin",
			(event) =>
			{
				if (event.target !== restRef.current?.activeElement) endRest();
			},
			options,
		);
		// The card belongs to the dock, whose commits do not run this hook.
		let cardDrawn = isCardDrawn(scroller);
		const cardObserver = new MutationObserver(() =>
		{
			const wasDrawn = cardDrawn;
			cardDrawn = isCardDrawn(scroller);
			if (cardDrawn && !wasDrawn && mayRefollow(pin)) refollow(pin);
		});
		cardObserver.observe(
			cardScope(scroller),
			{
				childList: true,
				subtree: true,
			},
		);
		return () =>
		{
			controller.abort();
			cardObserver.disconnect();
		};
	};

	const evaluate = () =>
	{
		const pin = pinRef.current;
		if (pin === undefined) return;
		const {scroller} = pin;
		const boundary = answerBoundary(items);
		const words = items[boundary];
		const row = words === undefined ? null : entryRow(scroller, words.entryIndex);
		// A following view mounts the answer's row in a later commit, which runs this again. A reader who is elsewhere has
		// missed the boundary, and must not be moved to it on coming back to the end.
		if (words !== undefined && row === null && pin.isPinned()) return;
		const answer = row?.querySelector("[data-transcript-prose]") ?? row;

		const previous = previousRef.current;
		const isNew = isNewBoundary(
			{
				previous,
				next: items,
				boundary,
				held: responding ? undefined : heldRef.current,
				currentText: answer?.textContent,
			},
		);
		previousRef.current = items;
		if (!responding) heldRef.current = undefined;
		if (!isNew || words === undefined || answer === null || !hasRespondedRef.current) return;
		if (!pin.isPinned() && !mayRefollow(pin)) return;

		const work = items[boundary - 1];
		if (work !== undefined && isExpanded(entryRow(scroller, work.entryIndex))) return;
		if (mustNotRest(scroller)) return;

		const {top, scrollTop, distanceToEnd} = pin.measure();
		const elementTop = answer.getBoundingClientRect().top;
		const room = Number(scroller.getAttribute("data-pinned-prompt-room"));
		const decision = restDecision(
			{
				fits: answerFits(
					{
						elementTop,
						usableTop: top,
						distanceToEnd,
						room,
					},
				),
				responding,
			},
		);
		if (decision === "hold")
		{
			heldRef.current =
			{
				key: words.key,
				...(pin.isPinned() &&
				{
					text: answer.textContent,
				}),
			};
			if (restRef.current !== undefined) restRef.current.continued = true;
			return;
		}
		if (decision === "follow")
		{
			if (!pin.isPinned()) refollow(pin);
			return;
		}
		endRest();
		const prompt = entryRow(scroller, promptIndex);
		const bubble = prompt?.querySelector('[data-cds="UserMessage"] > div') ?? prompt;
		pin.restAt(
			scrollTop +
				restOffset(
					{
						elementTopInRow: elementTop - top,
						room,
						promptDistance: bubble == null ? undefined : elementTop - bubble.getBoundingClientRect().top,
					},
				),
		);
		const rested = pin.measure();
		if (rested.distanceToEnd <= END_TOLERANCE_PIXELS)
		{
			refollow(pin);
			return;
		}
		restRef.current =
		{
			element: answer,
			entryKey: words.key,
			offset: answer.getBoundingClientRect().top - rested.top,
			scrollTop: rested.scrollTop,
			scrollHeight: rested.scrollHeight,
			activeElement: document.activeElement,
			at: performance.now(),
			continued: false,
			stop: watchRest(pin),
		};
	};

	// Every commit, since the window can mount the answer's row without new items. Upstream waits a microtask too, so
	// the follow effect above this one has run.
	useEffect(() =>
	{
		hasRespondedRef.current ||= responding;
		queueMicrotask(evaluate);
	});

	useEffect(() =>
	{
		if (responding && restRef.current !== undefined) restRef.current.continued = true;
	}, [responding]);

	const onTurnChange = useEffectEvent(() =>
	{
		const pin = pinRef.current;
		const rest = restRef.current;
		if (pin === undefined || rest === undefined) return;
		// The items start after the last prompt, so a newer one leaves the answer out.
		const hasNewerPrompt = !items.some((item) => item.key === rest.entryKey);
		const grewSince = rest.continued && !responding && pin.measure().scrollHeight > rest.scrollHeight;
		if ((hasNewerPrompt || grewSince) && mayRefollow(pin)) refollow(pin);
	});
	useEffect(() =>
	{
		onTurnChange();
	}, [promptIndex, responding]);

	useEffect(() => () => restRef.current?.stop(), []);
}
