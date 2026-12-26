import {useEffect, useRef} from "react";

import {matchesShortcut} from "../lib/shortcuts/match";
import {useShortcut} from "./use-shortcut";

/** The slice of the transcript virtualizer that prompt jumping needs. */
export interface PromptJumpVirtualizer
{
	/** Entry indices of the user prompts, ascending. */
	promptIndices: readonly number[];
	/** Top of an entry, in pixels from the top of the list. */
	entryOffset(index: number): number;
	/** Top edge of the visible transcript, in pixels from the top of the list. */
	viewportOffset(): number;
	/** Whether the transcript is scrolled to within {@link PROMPT_JUMP_SLACK} of its end. */
	atBottom(): boolean;
	/** Scroll so the entry's content lands {@link PROMPT_LANDING_OFFSET} below the top of the visible transcript. */
	scrollToEntry(index: number): void;
}

/** Upstream c1c1ec7b9 `Fe`: a jump lands the prompt this many pixels below the top of the visible transcript. */
export const PROMPT_LANDING_OFFSET = 20;

/** Upstream c73f45bc3 `yp`: how far a prompt may sit outside the landing band, or the scroll from its end, in pixels. */
export const PROMPT_JUMP_SLACK = 12;

/** Upstream cf74bc599 `Ok`: how long the last landed prompt stays the one the next jump steps from. */
const ANCHOR_MILLISECONDS = 1500;

/** Upstream cf74bc599 `Dk`: pressing these alone keeps the anchor. */
const MODIFIER_KEYS: ReadonlySet<string> = new Set(["Alt", "AltGraph", "Control", "Meta", "Shift"]);

type Direction = "previous" | "next";

/** The prompt the last jump landed on, and when. */
interface Anchor
{
	index: number;
	at: number;
}

/** Upstream c73f45bc3 `yp`: steps from the anchor when there is one, else from the prompts around the viewport top. */
function promptJumpTarget(
	virtualizer: PromptJumpVirtualizer,
	direction: Direction,
	anchor: Anchor | null,
): number | undefined
{
	const {promptIndices} = virtualizer;
	const anchorPosition = anchor === null ? -1 : promptIndices.indexOf(anchor.index);
	if (anchorPosition !== -1) return promptIndices[anchorPosition + (direction === "previous" ? -1 : 1)];
	const viewportTop = virtualizer.viewportOffset();
	if (direction === "previous")
	{
		return promptIndices.findLast((index) => virtualizer.entryOffset(index) < viewportTop - PROMPT_JUMP_SLACK);
	}
	if (virtualizer.atBottom()) return undefined;
	// A prompt in the landing band is the current one, not the next.
	const landingBottom = viewportTop + PROMPT_LANDING_OFFSET + PROMPT_JUMP_SLACK;
	return promptIndices.find((index) => virtualizer.entryOffset(index) > landingBottom);
}

/**
 * Bind ⌥⌘↑ / ⌥⌘↓ (Alt+↑ / Alt+↓ off mac) to jump between user prompts. Quick presses chain from the last landed
 * prompt, even mid-glide, until the reader scrolls, points or types.
 */
export function usePromptJump(virtualizer: PromptJumpVirtualizer): void
{
	const anchorRef = useRef<Anchor | null>(null);

	useEffect(() =>
	{
		const clear = () =>
		{
			anchorRef.current = null;
		};
		const clearOnKey = (event: KeyboardEvent) =>
		{
			if (MODIFIER_KEYS.has(event.key)) return;
			if (matchesShortcut(event, "jump_prev_prompt") || matchesShortcut(event, "jump_next_prompt")) return;
			clear();
		};
		const listeners = new AbortController();
		const {signal} = listeners;
		for (const type of ["wheel", "touchmove", "pointerdown"])
		{
			window.addEventListener(
				type,
				clear,
				{
					capture: true,
					passive: true,
					signal,
				},
			);
		}
		window.addEventListener(
			"keydown",
			clearOnKey,
			{
				capture: true,
				signal,
			},
		);
		return () =>
		{
			listeners.abort();
		};
	}, []);

	const jump = (direction: Direction): boolean =>
	{
		const anchor = anchorRef.current;
		const isFresh = anchor !== null && performance.now() - anchor.at <= ANCHOR_MILLISECONDS;
		const target = promptJumpTarget(virtualizer, direction, isFresh ? anchor : null);
		if (target === undefined) return false;
		anchorRef.current =
		{
			index: target,
			at: performance.now(),
		};
		virtualizer.scrollToEntry(target);
		return true;
	};
	useShortcut("jump_prev_prompt", () => jump("previous"));
	useShortcut("jump_next_prompt", () => jump("next"));
}
