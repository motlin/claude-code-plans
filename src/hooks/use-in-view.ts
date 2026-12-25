import {type RefObject, useEffect, useState} from "react";

import {findScrollContainer, toObserverRoot} from "../components/scroll-container";

/**
 * Whether `ref`'s element is within `rootMargin` of its scroll container's visible area. Always true where
 * IntersectionObserver is unavailable. The observer is rooted at the scroll container because a margin on the viewport
 * doesn't reach past a nested scroller's clip.
 */
export function useInView(
	ref: RefObject<Element | null>,
	{
		rootMargin,
	}:
	{
		rootMargin: string;
	},
): boolean
{
	const [inView, setInView] = useState(() => typeof IntersectionObserver === "undefined");
	useEffect(() =>
	{
		const element = ref.current;
		if (element === null || typeof IntersectionObserver === "undefined") return undefined;
		const observer = new IntersectionObserver(
			(entries) =>
			{
				const latest = entries.at(-1);
				if (latest !== undefined) setInView(latest.isIntersecting);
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
	}, [ref, rootMargin]);
	return inView;
}
