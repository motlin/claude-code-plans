import {type RefObject, useLayoutEffect} from "react";

import
{
	APPROVAL_BODY_SELECTOR,
	APPROVAL_CAP_VAR,
	APPROVAL_RECLAIM_VAR,
	createConversationCapFitter,
} from "../lib/approval-conversation-cap";
import {maybe, nearestScroller, windowOf} from "../lib/read-gate";

/** Upstream `Ee`: animation frames that re-resolve the card's scroller after the first lookup. */
const SCROLLER_RETRIES = 5;

/**
 * Upstream's conversation cap driver (c2d1aeb56 `Ee`, 2026-12): while `on`, looks up the card's nearest scroller now
 * and on each of the next five animation frames; whenever it differs from the last lookup, tears down the old fitter
 * (disconnect and remove both properties) and binds a new one, which measures and measures again whenever the
 * scroller, its child holding the card, the card's parent, or the card body resizes. Turning off or unmounting
 * disconnects and removes both properties from the card.
 *
 * `onLowView` hears each fit's view, roomy (true) or low (false). Only the first lookup can report low: once it is
 * done, upstream reports every later fit as roomy, so a card never changes shape after it is drawn.
 */
export function useApprovalConversationCap(
	ref: RefObject<HTMLElement | null>,
	on: boolean,
	onLowView?: (roomy: boolean) => void,
): void
{
	useLayoutEffect(() =>
	{
		const card = ref.current;
		const win = windowOf(card);
		if (!on || card === null || win === null) return undefined;
		let frame: number | undefined;
		let tries = 0;
		let bound: HTMLElement | null = null;
		let stop: (() => void) | undefined;
		let settled = false;
		const bind = (scroller: HTMLElement) =>
		{
			const fitter = createConversationCapFitter(card, win, scroller, (roomy) => onLowView?.(settled || roomy));
			fitter.measure();
			// Without a ResizeObserver (jsdom) the fitter still measures once.
			const Resize = maybe(win.ResizeObserver) ?? maybe(globalThis.ResizeObserver);
			const observer = Resize === undefined ? undefined : new Resize(fitter.measure);
			observer?.observe(scroller);
			observer?.observe(fitter.column);
			observer?.observe(fitter.parent);
			const body = card.querySelector(APPROVAL_BODY_SELECTOR);
			if (body !== null) observer?.observe(body);
			return () =>
			{
				observer?.disconnect();
				card.style.removeProperty(APPROVAL_CAP_VAR);
				card.style.removeProperty(APPROVAL_RECLAIM_VAR);
			};
		};
		const resolve = () =>
		{
			frame = undefined;
			const scroller = nearestScroller(card, win);
			if (scroller !== bound)
			{
				stop?.();
				stop = scroller === null ? undefined : bind(scroller);
				bound = scroller;
			}
			if (tries < SCROLLER_RETRIES)
			{
				tries += 1;
				frame = win.requestAnimationFrame(resolve);
			}
		};
		resolve();
		settled = true;
		return () =>
		{
			if (frame !== undefined) win.cancelAnimationFrame(frame);
			stop?.();
		};
	}, [ref, on, onLowView]);
}
