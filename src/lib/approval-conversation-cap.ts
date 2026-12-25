/**
 * Upstream's approval conversation cap fitter (claude.ai/code chunk c2d1aeb56 `Te`, re-ported 2026-12-19 from
 * c2d1aeb56-CWKbfrqY; excerpt in `.llm/upstream-sync/dumps/approval-conversation-cap-fit-fitter-2026-12-19.txt`): an
 * in-flow tool card at the end of the conversation caps its height to what the transcript scroller can show, never
 * below its chrome (including its own scrollTop) plus a body floor of max(34px, body min-height), and pulls up the
 * tail space under it. Pure DOM; `hooks/use-approval-conversation-cap.ts` drives it. Left out: the closest
 * `[data-rocksteady-sizer]` content end and a `[data-end-hold-lowered]` ancestor's `--end-hold-room` (no local
 * surface); everything behind upstream's gated `commandPlace === "leads"` value floor (`we`/`[data-approval-value]`,
 * `data-scrolls-whole`, and its use of the low-view callback); and the `[data-approval-queue]` `data-above-card` toggle (`Q`).
 * Local adaptation: upstream's composer dock sits outside the transcript column and the scroller reserves it as
 * scroll-padding-bottom, but the local session page's composer footer (`[data-session-footer]`) is sticky inside the
 * scroller's column, so the fitter never counts it as a row after the card and subtracts its height from the room.
 */
/** Upstream `E`: the card's height cap, read by the in-flow tool card root's max-height. */
export const APPROVAL_CAP_VAR = "--approval-conversation-cap";
/** Upstream `D`: the tail space the card reclaims, read by the in-flow tool card root's negative bottom margin. */
export const APPROVAL_RECLAIM_VAR = "--approval-conversation-end-reclaim";
/** Upstream `O`: the gap the reclaim leaves under the card. */
const GAP = 8;
/** Upstream `k`: the most tail space the card reclaims. */
const RECLAIM_CAP = 40;
/** Upstream `A`: the body never caps below this. */
const BODY_FLOOR = 34;
/** Upstream's low view: a conversation at most this tall moves the title into the card's body. */
const LOW_VIEW = 292;
/** Upstream reports no low view in a window this short, whose card isn't capped at all (`vh-max-320:max-h-none`). */
const TINY_WINDOW = 320;
/** Upstream `j` (`.epitaxy-approval-body`), the local body attribute. */
export const APPROVAL_BODY_SELECTOR = "[data-approval-card-body]";
/** The local session page's composer footer, sticky inside the scroller's column (upstream docks it outside). */
const SESSION_FOOTER_ATTRIBUTE = "data-session-footer";

/** The local sticky composer footer, which stands in for upstream's dock scroll-padding. */
function isStickyFooter(element: Element, style: CSSStyleDeclaration): boolean
{
	return style.position === "sticky" && element.hasAttribute(SESSION_FOOTER_ATTRIBUTE);
}

/** The sticky composer footer in the scroller, null without one. */
export function stickyFooterOf(scroller: Element, win: Window): Element | null
{
	const footer = scroller.querySelector(`[${SESSION_FOOTER_ATTRIBUTE}]`);
	return footer !== null && isStickyFooter(footer, win.getComputedStyle(footer)) ? footer : null;
}

/** Upstream `R`. */
export function capValue(room: number, floor: number): string
{
	return `max(min(max(60vh, calc(22.5rem * var(--cds-rem-scale, 1))), ${room}px), ${floor}px)`;
}

/** Upstream `z`: floors `value`, but holds `previous` through a 1px rise so the cap doesn't flicker. */
function roundDown(value: number, previous: number): number
{
	const rounded = Math.floor(value + 0.05);
	return rounded === previous + 1 ? previous : rounded;
}

/** Upstream `B`: ceils `value`, but holds `previous` through a 1px drop. */
function roundUp(value: number, previous: number): number
{
	return -roundDown(-value, -previous);
}

/** Upstream shared-0 `ve`: a CSS length in px, 0 for `auto`, empty or anything unparsable. */
export function px(value: string): number
{
	return Number.parseFloat(value) || 0;
}

/** Upstream `N`: the card's flow box, the outermost `display: contents` wrapper around it. */
function flowBox(card: Element, win: Window): Element
{
	let flow = card;
	for (
		let parent = card.parentElement;
		parent !== null && win.getComputedStyle(parent).display === "contents";
		parent = parent.parentElement
	)
	{
		flow = parent;
	}
	return flow;
}

/**
 * Upstream `P`: whether the element shows below `after` (the card's content end). Locally it also skips the sticky
 * composer footer, which upstream keeps outside the column.
 */
function visible(element: Element, after: number, win: Window): boolean
{
	if (element.getAttribute("aria-hidden") !== null && element.childElementCount === 0) return false;
	const style = win.getComputedStyle(element);
	if (style.display === "contents") return [...element.children].some((child) => visible(child, after, win));
	if (style.position === "absolute" || style.position === "fixed" || isStickyFooter(element, style)) return false;
	const box = element.getBoundingClientRect();
	return box.height > 0 && box.top >= after - 1;
}

/**
 * Upstream `F`: nothing visible follows `start` at any level up to the scroller (also before it, at a level whose
 * CSS `order` moves it).
 */
function lastVisible(start: Element, scroller: Element, after: number, win: Window): boolean
{
	for (let node = start; node !== scroller && node.parentElement !== null; node = node.parentElement)
	{
		for (let next = node.nextElementSibling; next !== null; next = next.nextElementSibling)
		{
			if (visible(next, after, win)) return false;
		}
		if ((Number.parseFloat(win.getComputedStyle(node).order) || 0) !== 0)
		{
			for (
				let previous = node.previousElementSibling;
				previous !== null;
				previous = previous.previousElementSibling
			)
			{
				if (visible(previous, after, win)) return false;
			}
		}
	}
	return true;
}

/** Upstream `I`: the bottom of the column's last child that is not absolute, fixed or sticky. */
function flowEnd(column: Element, win: Window): number | undefined
{
	for (let child = column.lastElementChild; child !== null; child = child.previousElementSibling)
	{
		const {position} = win.getComputedStyle(child);
		if (!["absolute", "fixed", "sticky"].includes(position)) return child.getBoundingClientRect().bottom;
	}
	return undefined;
}

export interface ConversationCapFitter
{
	/** The scroller's direct child that holds the card, which the driver also observes. */
	column: Element;
	/** The card's flow box parent, which the driver also observes. */
	parent: Element;
	measure: () => void;
}

/**
 * Upstream `Te`'s measure: writes or removes the cap and the end reclaim on `card.style`. Two clipped measures in a
 * row under a cap make it stop capping for the fitter's lifetime. Each measure of a laid-out scroller reports whether
 * its view is roomy (true) or low (false).
 */
export function createConversationCapFitter(
	card: HTMLElement,
	win: Window,
	scroller: HTMLElement,
	onLowView?: (roomy: boolean) => void,
): ConversationCapFitter
{
	const flow = flowBox(card, win);
	let column = flow;
	while (column.parentElement !== null && column.parentElement !== scroller) column = column.parentElement;
	const parent = flow.parentElement ?? flow;
	let gaveUp = false;
	let wasOver = false;
	let previousRoom = Number.NaN;
	let previousFloor = Number.NaN;
	const measure = () =>
	{
		const scrollerStyle = win.getComputedStyle(scroller);
		const box = card.getBoundingClientRect();
		const reclaimNow = px(card.style.getPropertyValue(APPROVAL_RECLAIM_VAR));
		const capped = card.style.getPropertyValue(APPROVAL_CAP_VAR) !== "";
		const after = box.bottom - reclaimNow;
		const contentEnd =
			(column === flow ? undefined : flowEnd(column, win)) ??
			scroller.getBoundingClientRect().top + scroller.clientTop + scroller.scrollHeight - scroller.scrollTop;
		const spare = Math.max(0, contentEnd - after - px(scrollerStyle.scrollPaddingBottom));
		const reclaim = lastVisible(flow, scroller, after, win)
			? Math.min(RECLAIM_CAP, Math.max(0, roundDown(spare - GAP, reclaimNow)))
			: 0;
		const view =
			scroller.clientHeight -
			px(scrollerStyle.scrollPaddingTop) -
			px(scrollerStyle.scrollPaddingBottom) -
			(stickyFooterOf(scroller, win)?.getBoundingClientRect().height ?? 0);
		const room = roundDown(view - (spare - reclaim), previousRoom);
		previousRoom = room;
		const body = card.querySelector(APPROVAL_BODY_SELECTOR);
		const lastBottom = card.lastElementChild?.getBoundingClientRect().bottom ?? box.bottom;
		const chrome =
			Math.max(box.height, lastBottom + card.scrollTop + px(win.getComputedStyle(card).paddingBottom) - box.top) -
			(body?.clientHeight ?? 0);
		const bodyFloor = Math.max(BODY_FLOOR, body === null ? 0 : px(win.getComputedStyle(body).minHeight));
		const over = capped && lastBottom > box.bottom + 1;
		if (over && wasOver) gaveUp = true;
		wasOver = over;
		const floor = roundUp(chrome + bodyFloor, previousFloor);
		previousFloor = floor;
		const atEnd = lastVisible(parent, scroller, after, win);
		if (reclaim > 0) card.style.setProperty(APPROVAL_RECLAIM_VAR, `${reclaim}px`);
		else card.style.removeProperty(APPROVAL_RECLAIM_VAR);
		if (!gaveUp && room > 0 && atEnd && Number.isFinite(floor))
			card.style.setProperty(APPROVAL_CAP_VAR, capValue(room, floor));
		else card.style.removeProperty(APPROVAL_CAP_VAR);
		if (view > 0) onLowView?.(view > LOW_VIEW || win.innerHeight <= TINY_WINDOW);
	};
	return {
		column,
		parent,
		measure,
	};
}
