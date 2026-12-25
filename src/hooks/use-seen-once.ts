import {type RefObject, useEffect, useState} from "react";

import {findScrollContainer, toObserverRoot} from "../components/scroll-container";

/**
 * Whether `ref`'s element has ever come within `rootMargin` of its scroll container's visible area; it stays true from
 * then on (upstream c44d00c7f `cf`'s add-only set). Always true where IntersectionObserver is unavailable. The
 * observer is rooted at the scroll container because a margin on the viewport doesn't reach past a nested scroller's
 * clip.
 */
export function useSeenOnce(
	ref: RefObject<Element | null>,
	{
		rootMargin,
	}:
	{
		rootMargin: string;
	},
): boolean
{
	const [seen, setSeen] = useState(() => typeof IntersectionObserver === "undefined");
	useEffect(() =>
	{
		const element = ref.current;
		if (seen || element === null) return undefined;
		const observer = new IntersectionObserver(
			(entries) =>
			{
				if (entries.some((entry) => entry.isIntersecting)) setSeen(true);
			},
			{
				root: toObserverRoot(findScrollContainer(element)),
				rootMargin,
			},
		);
		observer.observe(element);
		return () =>
		{
			observer.disconnect();
		};
	}, [ref, rootMargin, seen]);
	return seen;
}
