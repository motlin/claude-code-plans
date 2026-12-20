import {useCallback, useRef, type RefCallback} from "react";
import {BALANCED_ATTR, bubbleBalanceWanted} from "../lib/bubble-balance";
import {loadedShrinkwrapEngine} from "../lib/shrinkwrap-loader";

/**
 * Upstream's balance layout policy on the UserMessage bubble (`P1(e, …, Il)`): toggles `data-balanced` on attach and
 * whenever the bubble's text or size changes, then refits the bubble's shrinkwrap so it hugs the rewrapped lines.
 * Merge it before the shrinkwrap ref, so the attribute is in place when the first fit measures.
 */
export function useBubbleBalance(): RefCallback<HTMLElement>
{
	const dispose = useRef<(() => void) | null>(null);
	return useCallback((el: HTMLElement | null) =>
	{
		dispose.current?.();
		dispose.current = null;
		if (el === null) return;
		const update = () =>
		{
			const wanted = bubbleBalanceWanted(el);
			if (wanted === el.hasAttribute(BALANCED_ATTR)) return;
			el.toggleAttribute(BALANCED_ATTR, wanted);
			loadedShrinkwrapEngine()?.refitShrinkwrap(el);
		};
		update();
		const win = el.ownerDocument.defaultView;
		const mutations = win?.MutationObserver ? new win.MutationObserver(update) : null;
		mutations?.observe(
			el,
			{
				subtree: true,
				childList: true,
				characterData: true,
			},
		);
		const resizes = win?.ResizeObserver ? new win.ResizeObserver(update) : null;
		resizes?.observe(el);
		dispose.current = () =>
		{
			mutations?.disconnect();
			resizes?.disconnect();
		};
	}, []);
}
