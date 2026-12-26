import {type MouseEvent, type RefObject, useCallback, useLayoutEffect, useRef, useState} from "react";

import type {SideChatEntry} from "../lib/side-chat-store";

/** The gap a reply leaves above its question. */
const QUESTION_GAP_PX = 8;
/** A thread this close to its end still counts as at the end. */
const AT_END_SLACK_PX = 4;
/** The Scroll to bottom button shows once the end is farther away than this. */
const JUMP_BUTTON_DISTANCE_PX = 200;

/** The thread as the last change left it, which tells whether the reader was at its end before the next one. */
interface SeenThread
{
	sessionId: string;
	entryCount: number;
	/** The last question had its answer, or some of it. */
	replied: boolean;
	scrollHeight: number;
	clientHeight: number;
	/** The reader pressed Scroll to bottom, so the answer that is growing keeps its end in view. */
	following: boolean;
}

function scrollToEnd(scroller: HTMLElement): void
{
	scroller.scrollTop = scroller.scrollHeight;
}

/** Where the last question sits just under the top of the scroller. */
function lastQuestionTop(scroller: HTMLElement): number
{
	const question = [...scroller.querySelectorAll(".epitaxy-user-turn")].at(-1);
	if (question === undefined) throw new Error("The side chat thread has no question");
	const offset = question.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
	return offset + scroller.scrollTop - QUESTION_GAP_PX;
}

/** Whether the user has text selected in the thread. */
export function holdsSelection(scroller: HTMLElement): boolean
{
	const selection = scroller.ownerDocument.getSelection();
	return (
		selection !== null &&
		!selection.isCollapsed &&
		(scroller.contains(selection.anchorNode) || scroller.contains(selection.focusNode))
	);
}

/**
 * Upstream's side chat scroll policy (`Yp`). A question scrolls the thread to its end, and a reply brings its question
 * to the top, never scrolling up. A reply leaves the view alone when the reader has scrolled away from the end or has
 * text selected in the thread. After Scroll to bottom, the end stays in view while that answer grows.
 */
export function useSideChatScroll({
	sessionId,
	entries,
	shown,
}: {
	sessionId: string;
	entries: readonly SideChatEntry[];
	/** The thread is in sight; it is placed afresh each time it comes back. */
	shown: boolean;
}):
{
	scrollerRef: RefObject<HTMLDivElement | null>;
	awayFromEnd: boolean;
	scrollToBottom: (event: MouseEvent<HTMLButtonElement>) => void;
}
{
	const scrollerRef = useRef<HTMLDivElement>(null);
	const seenRef = useRef<SeenThread | null>(null);
	const [awayFromEnd, setAwayFromEnd] = useState(false);
	const entryCount = entries.length;
	const lastEntry = entries.at(-1);
	const answer = lastEntry?.answer ?? "";
	const status = lastEntry?.status;
	const replied = answer !== "" || status === "error";
	const visible = shown && entryCount > 0;

	const measure = useCallback(() =>
	{
		const scroller = scrollerRef.current;
		setAwayFromEnd(
			scroller !== null &&
				scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop > JUMP_BUTTON_DISTANCE_PX,
		);
	}, []);

	useLayoutEffect(() =>
	{
		const scroller = scrollerRef.current;
		if (scroller === null || !visible)
		{
			seenRef.current = null;
			measure();
			return;
		}
		const seen = seenRef.current?.sessionId === sessionId ? seenRef.current : null;
		// The larger height, since the browser has already moved a thread at its end when the scroller grew.
		const wasAtEnd =
			seen !== null &&
			scroller.scrollTop + Math.max(seen.clientHeight, scroller.clientHeight) >=
				seen.scrollHeight - AT_END_SLACK_PX;
		const following = seen !== null && seen.following && seen.replied && replied && wasAtEnd;
		seenRef.current =
		{
			sessionId,
			entryCount,
			replied,
			scrollHeight: scroller.scrollHeight,
			clientHeight: scroller.clientHeight,
			following,
		};
		const asked = seen !== null && entryCount > seen.entryCount;
		if (seen === null) scroller.scrollTop = replied ? lastQuestionTop(scroller) : scroller.scrollHeight;
		else if (asked && !replied) scrollToEnd(scroller);
		else if (replied && (asked || (wasAtEnd && !holdsSelection(scroller))))
		{
			if (following) scrollToEnd(scroller);
			else scroller.scrollTop = Math.max(scroller.scrollTop, lastQuestionTop(scroller));
		}
		measure();
	}, [sessionId, entryCount, answer, status, replied, visible, measure]);

	useLayoutEffect(() =>
	{
		const scroller = scrollerRef.current;
		if (scroller === null || !visible) return undefined;
		let placed = false;
		const observer = new ResizeObserver(() =>
		{
			const seen = seenRef.current;
			// Long questions fold only after the thread's first layout, which moves the question it was placed at.
			if (!placed && seen?.replied === true) scroller.scrollTop = lastQuestionTop(scroller);
			placed = true;
			// A thread that got shorter has a nearer end; one that only grew leaves a reader at its end there.
			if (seen !== null) seen.scrollHeight = Math.min(seen.scrollHeight, scroller.scrollHeight);
			measure();
		});
		observer.observe(scroller);
		for (const column of scroller.children) observer.observe(column);
		scroller.addEventListener(
			"scroll",
			measure,
			{
				passive: true,
			},
		);
		return () =>
		{
			observer.disconnect();
			scroller.removeEventListener("scroll", measure);
		};
	}, [sessionId, visible, measure]);

	const scrollToBottom = useCallback(
		(event: MouseEvent<HTMLButtonElement>) =>
		{
			const scroller = scrollerRef.current;
			if (scroller === null) return;
			// The button goes inert at the end; its focus moves to the messages instead of dropping to the page.
			if (event.currentTarget.ownerDocument.activeElement === event.currentTarget)
				scroller.querySelector<HTMLElement>('[role="group"]')?.focus(
					{
						preventScroll: true,
					},
				);
			if (seenRef.current !== null) seenRef.current.following = true;
			scrollToEnd(scroller);
			measure();
		},
		[measure],
	);

	return {
		scrollerRef,
		awayFromEnd,
		scrollToBottom,
	};
}
