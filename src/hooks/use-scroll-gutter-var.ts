import {useLayoutEffect, type RefObject} from "react";

/**
 * Publish the scroller's per-edge scrollbar gutter (`scrollbar-gutter: stable
 * both-edges` reserves one on each side) as `--scroll-gutter`, so content inside
 * can size itself from the scroller's full width. A `laneRef` element outside the
 * scroller (the session tile) also receives it as `--rail-row-lane`, upstream's
 * name for the lane the titlebar's end padding follows. The scroller's visible height
 * goes out as `--session-scrollport-height`, which caps the sticky composer dock
 * inside it the way upstream's min-h-0 flex parent bounds its chat column.
 */
export function useScrollGutterVar(ref: RefObject<HTMLElement | null>, laneRef?: RefObject<HTMLElement | null>): void
{
	useLayoutEffect(() =>
	{
		const element = ref.current;
		if (element === null) return undefined;
		// The CSS falls back to 0px, so a scroller without gutters is never written to.
		let current = "0px";
		let height = "";
		const measure = () =>
		{
			const nextHeight = `${element.clientHeight}px`;
			if (nextHeight !== height)
			{
				height = nextHeight;
				element.style.setProperty("--session-scrollport-height", height);
			}
			const gutter = `${(element.offsetWidth - element.clientWidth) / 2}px`;
			if (gutter === current) return;
			current = gutter;
			element.style.setProperty("--scroll-gutter", gutter);
			laneRef?.current?.style.setProperty("--rail-row-lane", gutter);
		};
		measure();
		if (typeof ResizeObserver === "undefined") return undefined;
		const observer = new ResizeObserver(measure);
		observer.observe(element);
		return () =>
		{
			observer.disconnect();
		};
	}, [ref, laneRef]);
}
