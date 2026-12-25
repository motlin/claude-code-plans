import type {TileId} from "../../lib/pane-layout";
import {stripAt} from "../../lib/side-panel-tabs";

/** The side panel strip a dragged tab or tile would join, and the tab it would go before, null for the end. */
export interface StripDrop
{
	/** The strip's `data-side-panel-strip`: its front tab, or empty for the main strip. */
	at: string;
	before: string | null;
	/** The ids of the strip's tabs now. */
	ids: string[];
}

/** How far a drag that collapsed the expanded pane goes on before it has a place to go: the tiles just came back. */
const COLLAPSE_HOLD_PX = 24;

/** Whether a drag at `point` is still held where it collapsed the expanded pane, null when it collapsed none. */
export function isHeldAtCollapse(
	collapsedAt:
	{
		x: number;
		y: number;
	} | null,
	point:
	{
		x: number;
		y: number;
	},
): boolean
{
	return collapsedAt !== null && Math.hypot(point.x - collapsedAt.x, point.y - collapsedAt.y) < COLLAPSE_HOLD_PX;
}

const STRIP_SELECTOR = "[data-side-panel-strip]";
const MARK = "data-tab-drop";

/**
 * Upstream's drop targets for a dragged tab (c3afa59a6): every visible strip, as wide as its tile. `exclude` leaves out
 * the strip of the tile being dragged, and `held` is the strip the drag is over already.
 */
export function findStripDrop(
	root: HTMLElement,
	point:
	{
		x: number;
		y: number;
	},
	held: string | null,
	exclude: TileId | null,
): StripDrop | null
{
	const strips = [...root.querySelectorAll<HTMLElement>(STRIP_SELECTOR)].flatMap((element) =>
	{
		const slot = element.closest<HTMLElement>("[data-tile-slot]");
		if (slot === null || slot.inert || slot.dataset["tileSlot"] === exclude) return [];
		const {top, bottom} = element.getBoundingClientRect();
		const {left, right} = slot.getBoundingClientRect();
		return [
			{
				element,
				at: element.dataset["sidePanelStrip"] ?? "",
				left,
				right,
				top,
				bottom,
			},
		];
	});
	const at = stripAt(strips, point, held);
	const strip = strips.find((other) => other.at === at);
	if (strip === undefined) return null;
	const boxes = [...strip.element.querySelectorAll<HTMLElement>("[data-vtb-id]")];
	const rtl = getComputedStyle(strip.element).direction === "rtl";
	const before = boxes.find((box) =>
	{
		if (box.dataset["vtbHidden"] !== undefined || box.dataset["vtbFixed"] !== undefined) return false;
		const {left, width} = box.getBoundingClientRect();
		const middle = left + width / 2;
		return rtl ? middle < point.x : middle > point.x;
	});
	return {
		at: strip.at,
		before: before?.dataset["vtbId"] ?? null,
		ids: boxes.map((box) => box.dataset["vtbId"] ?? ""),
	};
}

/** Marks the strip a drag would join, which lights up; null clears the mark. */
export function markStripDrop(root: HTMLElement, drop: StripDrop | null): void
{
	for (const strip of root.querySelectorAll<HTMLElement>(STRIP_SELECTOR))
		strip.toggleAttribute(MARK, strip.dataset["sidePanelStrip"] === drop?.at);
}
