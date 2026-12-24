import {useEffect, useRef, type RefObject} from "react";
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
	isPinned: () => boolean;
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
}

/** Closer to the end than this, the view is at the end rather than at rest. */
const END_TOLERANCE_PIXELS = 2;

function entryRow(scroller: Element, entryIndex: number): Element | null
{
	return scroller.querySelector(`[data-transcript-entry-index="${entryIndex}"]`);
}

function isExpanded(row: Element | null): boolean
{
	return row?.querySelector("[data-cds-row-toggle]")?.getAttribute("aria-expanded") === "true";
}

/** Upstream `ga`'s skip conditions: the reader cannot see the transcript, or is busy with something in it. */
function mustNotRest(scroller: Element): boolean
{
	const cardScope = scroller.closest("[data-session-tile]") ?? scroller;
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
		cardScope.querySelector(WAITING_CARD_SELECTOR) !== null
	);
}

/**
 * Upstream c0b85942d `ga`: when a live turn's work turns into its answer, the view keeps following the end only while
 * the answer's first line stays below the pinned prompt. Otherwise it stops there, with that line right under the prompt.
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
		if (!isNew || words === undefined || answer === null || !hasRespondedRef.current || !pin.isPinned()) return;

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
				text: answer.textContent,
			};
			return;
		}
		if (decision === "follow") return;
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
		if (rested.distanceToEnd <= END_TOLERANCE_PIXELS) return;
		restRef.current =
		{
			element: answer,
			entryKey: words.key,
			offset: answer.getBoundingClientRect().top - rested.top,
			scrollTop: rested.scrollTop,
			scrollHeight: rested.scrollHeight,
			activeElement: document.activeElement,
			at: performance.now(),
		};
	};

	// Every commit, since the window can mount the answer's row without new items. Upstream waits a microtask too, so
	// the follow effect above this one has run.
	useEffect(() =>
	{
		hasRespondedRef.current ||= responding;
		queueMicrotask(evaluate);
	});
}
