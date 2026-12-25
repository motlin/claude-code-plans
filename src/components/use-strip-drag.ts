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
import {dragOver, STRIP_SLOP_PX} from "../lib/side-panel-tabs";
import type {Point, TilePress} from "./panes/use-tile-drag";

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
	/** Whether a pane covers the tiles, which a tab leaving the strip collapses. */
	expanded: boolean;
	/** Drags the strip's tile when its tabs are all of one pane; false when there is a pane to tear out. */
	dragTile: (press: TilePress, point: Point) => boolean;
	/** The tab is off the strip with the pointer at `point`, which another strip or a tile of its own may take. */
	tearOut: (id: string, start: Point, point: Point) => void;
	/** The tab came back to the strip, or was released off it with `commit`. */
	endTearOut: (commit: boolean) => void;
}

/** How far a tab goes past its tile's sides before it leaves the strip (upstream's `tearOutRow`). */
const TEAR_OUT_SIDE_PX = 40;

/** Whether the pointer has taken a tab off the strip; one already `torn` off is back only once inside its row. */
function isOffStrip(list: HTMLElement, {x, y}: Point, torn: boolean): boolean
{
	const strip = (list.closest("[data-side-panel-strip]") ?? list).getBoundingClientRect();
	const tile = (list.closest("[data-tile-slot]") ?? list).getBoundingClientRect();
	const slop = torn ? 0 : STRIP_SLOP_PX;
	const side = torn ? 0 : TEAR_OUT_SIDE_PX;
	return y < strip.top - slop || y > strip.bottom + slop || x < tile.left - side || x > tile.right + side;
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
 * puts it back. Tabs marked `data-vtb-fixed` and those in the More tabs menu are never passed. A tab taken off the strip
 * is torn out: the host shows where it would go, and the only tab of a strip takes its whole tile along.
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
			latest.current.endTearOut(false);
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
			const {pointerId, pointerType, clientX: startX, clientY: startY} = event;
			const doc = tab.ownerDocument;
			const listening = new AbortController();
			let drag:
			{
				grab: number;
				over: string;
			} | null = null;
			let torn = false;
			const rest = () =>
			{
				delete box.dataset["dragging"];
				box.style.backgroundColor = "";
				for (const other of list.querySelectorAll<HTMLElement>(":scope > [data-vtb-id]"))
					other.style.transform = "";
			};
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
				if (torn)
				{
					torn = false;
					latest.current.endTearOut(commit);
					return;
				}
				if (drag === null) return;
				const {over} = drag;
				drag = null;
				slideTabs(list, () =>
				{
					rest();
					if (!commit || !box.isConnected) return;
					if (over !== id) latest.current.drop(id, over);
					else if (latest.current.shownId !== id) latest.current.select(id);
				});
			};
			const move = (moved: PointerEvent) =>
			{
				const point =
				{
					x: moved.clientX,
					y: moved.clientY,
				};
				// A lone tab has no place to move to, so it leaves at once (upstream's `tearsOutAtOnce`), except that an
				// expanded pane stays so until the tab is off its strip.
				const lone = list.querySelectorAll(":scope > [data-vtb-id]").length === 1;
				const far = Math.hypot(point.x - startX, point.y - startY) >= DRAG_START_PX;
				const outside = isOffStrip(list, point, torn);
				if (lone && !(far && (outside || !latest.current.expanded))) return;
				const off = lone || outside;
				if (drag === null && !torn)
				{
					if (!off && Math.abs(moved.clientX - startX) < DRAG_START_PX) return;
					spent.current = true;
				}
				if (off)
				{
					const press =
					{
						button: 0,
						pointerId,
						clientX: startX,
						clientY: startY,
						currentTarget: tab,
					};
					if (!torn)
					{
						if (drag !== null) slideTabs(list, rest);
						drag = null;
						if (latest.current.dragTile(press, point))
						{
							detach();
							return;
						}
						torn = true;
						tab.setPointerCapture(pointerId);
					}
					latest.current.tearOut(
						id,
						{
							x: startX,
							y: startY,
						},
						point,
					);
					return;
				}
				if (torn)
				{
					torn = false;
					latest.current.endTearOut(false);
				}
				// A fixed tab keeps its place in the strip, but leaves it with its pane.
				if (box.dataset["vtbFixed"] !== undefined) return;
				if (drag === null)
				{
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
					if ((drag === null && !torn) || key.key !== "Escape") return;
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
