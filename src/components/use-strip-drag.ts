import
{
	type PointerEvent as ReactPointerEvent,
	type RefObject,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
} from "react";
import {flushSync} from "react-dom";

import {isMotionReduced} from "../lib/reduced-motion";
import {dragOver} from "../lib/side-panel-tabs";

/** How far the pointer goes along the strip before a press becomes a drag. */
const DRAG_START_PX = 4;

/**
 * Upstream's `Jn` (cfe7c4b3b): runs a move and slides each tab box from its old place to its new one. The element
 * focused in the strip keeps focus, which its box loses when React moves it.
 */
export function slideTabs(list: HTMLElement, move: () => void): void
{
	const boxes = [...list.querySelectorAll<HTMLElement>(":scope > [data-vtb-id]:not([data-vtb-hidden])")];
	const before = boxes.map((box) => box.getBoundingClientRect().left);
	const focused = list.querySelector<HTMLElement>(":focus");
	flushSync(move);
	focused?.focus(
		{
			preventScroll: true,
		},
	);
	if (isMotionReduced(list.ownerDocument)) return;
	boxes.forEach((box, index) =>
	{
		const from = (before[index] ?? 0) - box.getBoundingClientRect().left;
		if (from === 0) return;
		box.animate(
			{
				translate: [`${from}px`, "0px"],
			},
			{
				duration: 200,
				easing: "ease-out",
				composite: "add",
			},
		);
	});
}

/** The first solid background behind `element`, so a lifted tab hides the ones it passes over (upstream's `Xn`). */
function solidBackground(element: HTMLElement): string
{
	for (let at: HTMLElement | null = element; at !== null; at = at.parentElement)
	{
		const {backgroundColor} = getComputedStyle(at);
		if (!/rgba|\//.test(backgroundColor)) return backgroundColor;
	}
	return "";
}

interface StripDragHost
{
	shownId: string;
	/** Shows a tab; dragging one with the mouse, or dropping one in its own place, shows it. */
	select: (id: string) => void;
	/** Moves `id` to the place `target` has; runs inside the slide. */
	drop: (id: string, target: string) => void;
}

export interface StripDrag
{
	/** For a tab's pointerdown; the press becomes a drag once it moves along the strip. */
	start: (id: string, event: ReactPointerEvent<HTMLElement>) => void;
	/** Ends a drag and puts its tab back, as Escape does. */
	cancel: () => void;
	/** Whether a click only ends a drag, so it must not press the tab. */
	endsDrag: (event: {detail: number}) => boolean;
}

/**
 * Upstream's strip drag (`$n`, cfe7c4b3b): the pressed tab follows the pointer along the strip while the tabs it
 * passes slide out of its way, and the release gives it the place it is over. Escape, a lost pointer or a menu opening
 * puts it back. Tabs marked `data-vtb-fixed` and those in the More tabs menu are never passed.
 */
export function useStripDrag(listRef: RefObject<HTMLElement | null>, host: StripDragHost): StripDrag
{
	const latest = useRef(host);
	useLayoutEffect(() =>
	{
		latest.current = host;
	});
	const active = useRef<
	{
		finish: (commit: boolean) => void;
		detach: () => void;
	} | null>(null);
	/** The press became a drag, so the click that follows its release is not a press. */
	const spent = useRef(false);
	useEffect(
		() => () =>
		{
			active.current?.detach();
		},
		[],
	);

	const start = useCallback(
		(id: string, event: ReactPointerEvent<HTMLElement>) =>
		{
			active.current?.finish(false);
			spent.current = false;
			const tab = event.currentTarget;
			const box = tab.closest<HTMLElement>("[data-vtb-id]");
			const list = listRef.current;
			if (event.button !== 0 || event.ctrlKey || box === null || list === null) return;
			const {pointerId, pointerType, clientX: startX} = event;
			const doc = tab.ownerDocument;
			const listening = new AbortController();
			let drag:
			{
				grab: number;
				over: string;
			} | null = null;
			const movable = () => [
				...list.querySelectorAll<HTMLElement>(
					":scope > [data-vtb-id]:not([data-vtb-hidden]):not([data-vtb-fixed])",
				),
			];

			const detach = () =>
			{
				listening.abort();
				active.current = null;
			};
			const finish = (commit: boolean) =>
			{
				detach();
				if (drag === null) return;
				const {over} = drag;
				drag = null;
				slideTabs(list, () =>
				{
					delete box.dataset["dragging"];
					box.style.backgroundColor = "";
					for (const other of list.querySelectorAll<HTMLElement>(":scope > [data-vtb-id]"))
						other.style.transform = "";
					if (!commit || !box.isConnected) return;
					if (over !== id) latest.current.drop(id, over);
					else if (latest.current.shownId !== id) latest.current.select(id);
				});
			};
			const move = (moved: PointerEvent) =>
			{
				if (drag === null)
				{
					if (Math.abs(moved.clientX - startX) < DRAG_START_PX) return;
					spent.current = true;
					if (pointerType === "mouse" && latest.current.shownId !== id)
					{
						flushSync(() =>
						{
							latest.current.select(id);
						});
					}
				}
				const boxes = movable();
				if (!boxes.includes(box))
				{
					finish(false);
					return;
				}
				if (drag === null)
				{
					drag =
					{
						grab: startX - box.getBoundingClientRect().left,
						over: id,
					};
					tab.setPointerCapture(pointerId);
					box.dataset["dragging"] = "true";
					box.style.backgroundColor = solidBackground(list);
				}
				const {grab, over} = drag;
				const next = dragOver(
					boxes.map((other) => (
					{
						id: other.dataset["vtbId"] ?? "",
						left: other.offsetLeft,
						width: other.offsetWidth,
					})),
					id,
					moved.clientX - grab - list.getBoundingClientRect().left + list.scrollLeft,
					parseFloat(getComputedStyle(list).columnGap) || 0,
					over,
				);
				if (next.over !== over)
				{
					drag.over = next.over;
					slideTabs(list, () =>
					{
						boxes.forEach((other, index) =>
						{
							if (other !== box) other.style.transform = `translateX(${next.shifts[index] ?? 0}px)`;
						});
					});
				}
				box.style.transform = `translateX(${next.left - box.offsetLeft}px)`;
			};
			const onPointer = (pointer: PointerEvent) =>
			{
				if (pointer.pointerId !== pointerId) return;
				if (pointer.type === "pointermove" && (pointer.buttons & 1) === 1) move(pointer);
				// A move with the button up is a release that never arrived.
				else finish(pointer.type === "pointerup" || pointer.type === "pointermove");
			};
			const options =
			{
				capture: true,
				signal: listening.signal,
			};
			for (const type of ["pointermove", "pointerup", "pointercancel", "pointerdown"] as const)
				doc.addEventListener(type, onPointer, options);
			doc.addEventListener(
				"keydown",
				(key) =>
				{
					if (drag === null || key.key !== "Escape") return;
					key.preventDefault();
					key.stopPropagation();
					finish(false);
				},
				options,
			);
			active.current =
			{
				finish,
				detach,
			};
		},
		[listRef],
	);
	const cancel = useCallback(() => active.current?.finish(false), []);
	const endsDrag = useCallback(({detail}: {detail: number}) =>
	{
		const ends = spent.current && detail > 0;
		spent.current = false;
		return ends;
	}, []);
	return {
		start,
		cancel,
		endsDrag,
	};
}
