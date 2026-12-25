import {visibleClip} from "./read-gate";

/**
 * True when a bare key (digit, Esc) should act on a docked card: nothing else is being
 * typed into, apart from the composer while it is still empty.
 */
export function dockKeyAllowed(target: EventTarget | null): boolean
{
	if (!(target instanceof HTMLElement)) return true;
	if (target.closest('[role="dialog"], [role="menu"], [role="listbox"]')) return false;
	const editable =
		target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target.isContentEditable;
	if (!editable) return true;
	return (
		target instanceof HTMLTextAreaElement &&
		target.value === "" &&
		target.closest('[data-focus-region="composer"]') !== null
	);
}

/** Upstream's approval arm grace (`armGraceMs`): an approval chord this soon after the card arms (paints, is re-enabled) is left alone. */
export const APPROVAL_ARM_GRACE_MS = 400;

/** The session composer's card; the side chat draws the same card, but its box is an ordinary field to a docked card. */
export const SESSION_COMPOSER_CARD_SELECTOR = "[data-composer-card]:not([data-side-session-pane] *)";

/** The session composer's textarea, with no slash or mention popup open. */
export function isIdleComposer(element: Element | null): element is HTMLTextAreaElement
{
	return (
		element instanceof HTMLTextAreaElement &&
		element.closest(SESSION_COMPOSER_CARD_SELECTOR) !== null &&
		!element.hasAttribute("aria-controls")
	);
}

/** Whether focus is where upstream's approval hotkey listens: the card, the page body, or the session composer with no popup open. */
export function approvalHotkeyFocusAllowed(card: HTMLElement): boolean
{
	const active = document.activeElement;
	return active === null || active === document.body || card.contains(active) || isIdleComposer(active);
}

/** Whether any of the card is inside the viewport; upstream's approval keys yield while it is scrolled away. */
export function onScreen(card: HTMLElement): boolean
{
	const rect = card.getBoundingClientRect();
	return rect.bottom >= 0 && rect.top <= window.innerHeight;
}

/** Upstream's `VS`: the card is hidden (`checkVisibility()` false) or wholly outside the viewport. */
export function elementOffscreen(card: HTMLElement): boolean
{
	if (typeof card.checkVisibility === "function" && !card.checkVisibility()) return true;
	return !onScreen(card);
}

/** How much of a decision row may be cut off on either axis while it still counts as fully shown. */
const DECISION_ROW_TOLERANCE_PX = 0.5;

/**
 * Upstream's `EF`: the card's decision row is hidden, cut off by the viewport or a clipping ancestor, or covered at
 * any of its four corners (probed 1px in). A row with no box is not obscured.
 */
export function decisionRowObscured(row: HTMLElement): boolean
{
	if (
		typeof row.checkVisibility === "function" &&
		!row.checkVisibility(
			{
				visibilityProperty: true,
			},
		)
	)
	{
		return true;
	}
	const rect = row.getBoundingClientRect();
	const clip = visibleClip(
		row,
		{
			box: rect,
		},
	);
	if (clip === null) return false;
	const shownHeight = Math.min(clip.bottom, window.innerHeight) - Math.max(0, clip.top);
	const shownWidth = Math.min(clip.right, window.innerWidth) - Math.max(0, clip.left);
	if (shownHeight < rect.height - DECISION_ROW_TOLERANCE_PX || shownWidth < rect.width - DECISION_ROW_TOLERANCE_PX)
	{
		return true;
	}
	return (
		typeof document.elementFromPoint === "function" &&
		[rect.top + 1, rect.bottom - 1].some((y) =>
			[rect.left + 1, rect.right - 1].some((x) => !row.contains(document.elementFromPoint(x, y))),
		)
	);
}
