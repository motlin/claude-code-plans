import {useCallback, useEffect, useLayoutEffect, useRef, useState} from "react";

import {MAX_PASSES, type PillGeometry, pillPass, type PillState} from "../lib/titlebar-pills";

/** Marks the title whose natural and visible widths drive the compaction. */
const TITLEBAR_TITLE_ATTRIBUTE = "data-titlebar-title";

/** Upstream `Jt`'s geometry read: the row's children, gaps and title widths. */
function readPillGeometry(root: HTMLElement, title: HTMLElement): PillGeometry | null
{
	if (title.clientWidth === 0) return null;
	const view = root.ownerDocument.defaultView ?? window;
	const children = Array.from(root.children).filter((child): child is HTMLElement =>
	{
		if (!(child instanceof view.HTMLElement)) return false;
		const style = view.getComputedStyle(child);
		return style.position !== "absolute" && style.display !== "none";
	});
	const rtl = view.getComputedStyle(root).direction === "rtl";
	const start = (rect: DOMRect) => (rtl ? -rect.right : rect.left);
	const end = (rect: DOMRect) => (rtl ? -rect.left : rect.right);
	let freePx = 0;
	let otherPx = 0;
	let previous: DOMRect | undefined;
	for (const child of children)
	{
		const rect = child.getBoundingClientRect();
		if (previous !== undefined) freePx += Math.max(0, start(rect) - end(previous));
		previous = rect;
		if (!child.contains(title)) otherPx += rect.width;
	}
	return {
		freePx,
		otherPx,
		titleClientPx: title.clientWidth,
		titleNaturalPx: title.scrollWidth,
		rootPx: root.clientWidth,
	};
}

const REST: PillState =
{
	compact: false,
	pillBudgetAtCollapse: -Infinity,
	compactedThisBurst: false,
};

/**
 * Upstream's measured titlebar (`Jt`), now only compacting: a ResizeObserver
 * reads the row and compacts the origin pills once the title truncates with no
 * free space, re-measuring after each change up to 8 passes.
 */
export function useTitlebarPillsCompact()
{
	const ref = useRef<HTMLDivElement>(null);
	const [pillsCompact, setPillsCompact] = useState(false);
	const state = useRef(REST);
	const passes = useRef(0);

	const measure = useCallback((): boolean =>
	{
		const root = ref.current;
		const title = root?.querySelector<HTMLElement>(`[${TITLEBAR_TITLE_ATTRIBUTE}]`);
		if (root == null || title == null) return false;
		const geometry = readPillGeometry(root, title);
		if (geometry === null) return false;
		const previous = state.current;
		const next = pillPass(geometry, previous);
		state.current = next;
		if (next.compact === previous.compact) return false;
		setPillsCompact(next.compact);
		return true;
	}, []);

	useLayoutEffect(() =>
	{
		passes.current += 1;
		if (passes.current > MAX_PASSES || !measure())
		{
			passes.current = 0;
			state.current =
			{
				...state.current,
				compactedThisBurst: false,
			};
		}
	}, [pillsCompact, measure]);

	useEffect(() =>
	{
		const root = ref.current;
		if (root === null || typeof ResizeObserver === "undefined") return undefined;
		const observer = new ResizeObserver(() =>
		{
			measure();
		});
		const targets = [root, ...Array.from(root.children), root.querySelector(`[${TITLEBAR_TITLE_ATTRIBUTE}]`)];
		for (const target of targets) if (target !== null) observer.observe(target);
		return () =>
		{
			observer.disconnect();
		};
	}, [measure]);

	return {
		ref,
		pillsCompact,
	};
}
