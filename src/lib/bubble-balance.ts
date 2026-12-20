/**
 * Upstream's user-bubble balance policy (claude.ai/code shared `Il`, live 2026-12-19): a bubble of three lines or
 * fewer carries `data-balanced`, which switches its text to `text-wrap-style: balance` (globals.css), so a short
 * prompt wraps into even lines and the shrinkwrap hugs them on both sides. Longer bubbles keep `pretty`.
 */
export const BALANCED_ATTR = "data-balanced";

const MAX_BALANCED_LINES = 3;
const MAX_SINGLE_LINE_CHARS = 250;

function linesOf(el: Element, lineHeight: number): number
{
	return Math.round(el.scrollHeight / lineHeight);
}

/** `Il.likely`: a bubble that measures one line balances when its text is short enough to stay short. */
function likelyBalanced(el: HTMLElement): boolean
{
	return el.textContent.length <= MAX_SINGLE_LINE_CHARS && el.closest(".text-wrap") === null;
}

/** `Il.wanted`: whether the bubble's text should wrap balanced, from its line height and first child's height. */
export function bubbleBalanceWanted(el: HTMLElement): boolean
{
	const style = el.ownerDocument.defaultView?.getComputedStyle(el);
	const lineHeight = Number.parseFloat(style?.lineHeight ?? "");
	const first = el.firstElementChild;
	if (!lineHeight || first === null || el.closest(".text-wrap") !== null) return false;
	const lines = linesOf(first, lineHeight);
	if (lines < 2) return likelyBalanced(el);
	if (lines > MAX_BALANCED_LINES) return false;
	for (const child of el.querySelectorAll("*"))
	{
		if (linesOf(child, lineHeight) > MAX_BALANCED_LINES && child.scrollHeight > child.clientHeight) return false;
	}
	return true;
}
