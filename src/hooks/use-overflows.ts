import {type RefObject, useEffect, useLayoutEffect, useState} from "react";

/** How `useOverflows` decides: the pixels content may run past its box, and whether nested mutations re-measure. */
export interface OverflowRule
{
	tolerance: number;
	subtree: boolean;
}

const EXACT: OverflowRule =
{
	tolerance: 0,
	subtree: false,
};

const overflowing = (element: HTMLElement, tolerance: number): boolean =>
	element.scrollHeight > element.clientHeight + tolerance;

/**
 * Upstream's overflow hook (cf0704cb0): whether `ref`'s content runs past its box on the y axis. It measures after
 * every render that changes `children`, once more after `document.fonts.ready`, whenever the element or any element
 * child resizes, and whenever a child comes or goes (its new children are observed, removed ones unobserved).
 * Upstream's other overflow hook (cb6930dae `ur`) is the `{tolerance: 1, subtree: true}` rule.
 */
export function useOverflows(
	ref: RefObject<HTMLElement | null>,
	children: unknown,
	{tolerance, subtree}: OverflowRule = EXACT,
): boolean
{
	const [overflows, setOverflows] = useState(false);
	useLayoutEffect(() =>
	{
		const element = ref.current;
		if (element !== null) setOverflows(overflowing(element, tolerance));
	}, [ref, children, tolerance]);
	useEffect(() =>
	{
		const element = ref.current;
		if (element === null) return undefined;
		let live = true;
		const measure = () =>
		{
			if (live) setOverflows(overflowing(element, tolerance));
		};
		const fonts = element.ownerDocument.fonts as FontFaceSet | undefined;
		fonts?.ready.then(measure).catch(() => {});
		const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
		resize?.observe(element);
		for (const child of element.children) resize?.observe(child);
		const mutation =
			typeof MutationObserver === "undefined"
				? null
				: new MutationObserver((records) =>
					{
						for (const record of records)
						{
							if (record.target !== element) continue;
							for (const node of record.addedNodes) if (node instanceof Element) resize?.observe(node);
							for (const node of record.removedNodes)
								if (node instanceof Element) resize?.unobserve(node);
						}
						measure();
					});
		mutation?.observe(
			element,
			{
				childList: true,
				subtree,
			},
		);
		return () =>
		{
			live = false;
			resize?.disconnect();
			mutation?.disconnect();
		};
	}, [ref, tolerance, subtree]);
	return overflows;
}
