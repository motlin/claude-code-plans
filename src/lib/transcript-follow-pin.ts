/**
 * Upstream's "follow latest" press/key release and still-click re-pin (cbb2d9547 `S8`, `O7`, `QDe`, `$De`, `k7`,
 * `_9`, and the `ske` feed hold props in shared-31's `pL`), and its focus rule for a list that follows the end
 * (c1c1ec7b9 `M6`, `k6`).
 */

import {MULTI_CLICK_MS, swallowMultiClicks} from "./multi-click-guard";

/**
 * Upstream `CU` (was `S8`): controls that open a pane or navigate instead of expanding in place keep the pin, unless
 * marked `data-transcript-keeps-pin="false"`.
 */
const TRANSCRIPT_KEEPS_PIN_SELECTOR =
	'[data-transcript-keeps-pin],[data-transcript-step-navigates],[data-failed-send-row] [data-cds="TextLink"][role="button"]';

/** The feed engine's own keeps: parts that continue the last turn, or are not rows at all. */
const TRANSCRIPT_NOT_ROWS_SELECTOR = "[data-transcript-continues-turn],[data-transcript-not-rows]";

/** Upstream `qM`: Enter/Space typed into these edits text rather than acting on the transcript. */
const FOLLOW_EDITABLE_SELECTOR =
	'input,textarea,select,[contenteditable=""],[contenteditable="true"],[contenteditable="plaintext-only"]';

/** Upstream `_9`'s narrower editable test for presses forwarded from rows carried outside the feed. */
const FORWARDED_EDITABLE_SELECTOR = 'input,textarea,[contenteditable="true"]';

/** Upstream `ua` (c0b85942d): set on the scroller while the Focus view follows the end. */
export const FOCUS_FOLLOWS_END_ATTR = "data-focus-follows-end";

/** Upstream `ua`: a second press within this distance of the first is on the same spot. */
const SAME_SPOT_PIXELS = 8;

/** Upstream `$De`. */
export const FOLLOW_REPIN_DELAY_MS = 500;

/** Upstream `QDe`: a press on one of these acts, so it never re-pins. */
const FOLLOW_REPIN_INTERACTIVE_SELECTOR =
	'a[href],button,summary,label,input,select,textarea,iframe,video,audio,:is([contenteditable], [data-text-editor]):not([contenteditable="false"], [data-text-editor][data-read-only]),[role="button"],[role="link"],[role="menuitem"],[role="tab"],[role="checkbox"],[role="switch"],[role="radio"],[data-cds-open-text],[data-transcript-click-acts]';

/**
 * Upstream `wU` (was `jwe`/`Kwe`): in a secondary transcript, a press whose nearest match is one of these acts, so it
 * releases follow, unless that match is a card panel.
 */
const SECONDARY_PRESS_INTERACTIVE_SELECTOR =
	'a[href],button,summary,label,input,select,textarea,iframe,video,audio,:is([contenteditable], [data-text-editor]):not([contenteditable="false"], [data-text-editor][data-read-only]),[role="button"],[role="link"],[role="menuitem"],[role="tab"],[role="checkbox"],[role="switch"],[role="radio"],[data-cds-open-text],[data-unmodified-lines],[data-transcript-click-acts],[data-card-panel]';

const CARD_PANEL_SELECTOR = "[data-card-panel]";

const ARTICLE_SELECTOR = '[role="article"]';

const FOCUS_GUARD_SELECTOR = "[data-base-ui-focus-guard]";

/** Local's composer dock sits inside the transcript's scroller; upstream's sits outside it. */
const DOCK_SELECTOR = "[data-session-footer]";

/** Upstream `FSe`. */
const FOCUSABLE_SELECTOR =
	'a[href], button, input, select, textarea, summary, iframe, object, embed, audio[controls], video[controls], [contenteditable]:not([contenteditable="false"]), [tabindex]';

/** Upstream `M6`: a focus this soon after a press belongs to the press, which has its own rules. */
const PRESS_FOCUS_MS = 500;

/** Upstream `M6`: Tab focus this close to the end leaves the scroll alone. */
const AT_TAIL_PIXELS = 2;

function within(target: EventTarget | null, selector: string): boolean
{
	return target instanceof Element && target.closest(selector) !== null;
}

function isActivationKey(key: string): boolean
{
	return key === "Enter" || key === " ";
}

/** Upstream `CU`. */
function keepsPin(target: EventTarget | null): boolean
{
	if (!(target instanceof Element)) return false;
	const keep = target.closest(TRANSCRIPT_KEEPS_PIN_SELECTOR);
	return keep !== null && keep.getAttribute("data-transcript-keeps-pin") !== "false";
}

function feedKeeps(target: EventTarget | null): boolean
{
	return keepsPin(target) || within(target, TRANSCRIPT_NOT_ROWS_SELECTOR);
}

/** The feed's pointerdown rule: release unless a keep target, or the press lands below the bottom overlay's top (`O7`). */
export function pressReleasesPin(
	event:
	{
		target: EventTarget | null;
		clientY?: number;
	},
	overlayTop = Number.POSITIVE_INFINITY,
): boolean
{
	if (feedKeeps(event.target)) return false;
	return !(event.clientY !== undefined && event.clientY > overlayTop);
}

/**
 * Upstream `wU`: a secondary transcript (the subagent pane) keeps following on a press on plain text or a card panel,
 * and releases only when the nearest acting element below the feed is an interactive control.
 */
export function secondaryPressKeepsFollow(event: {
	target: EventTarget | null;
	currentTarget: EventTarget | null;
	composedPath(): EventTarget[];
}): boolean
{
	if (keepsPin(event.target)) return true;
	for (const node of event.composedPath())
	{
		if (node === event.currentTarget) break;
		if (!(node instanceof Element)) continue;
		if (node.matches(SECONDARY_PRESS_INTERACTIVE_SELECTOR)) return node.matches(CARD_PANEL_SELECTOR);
	}
	return true;
}

/** The feed's keydown rule: only Enter/Space, never in an editable field or on a keep target. */
export function keyReleasesPin(event: {key: string; target: EventTarget | null}): boolean
{
	return isActivationKey(event.key) && !within(event.target, FOLLOW_EDITABLE_SELECTOR) && !feedKeeps(event.target);
}

/** Upstream `rm`: the keys that still scroll up with Ctrl, Alt or Meta held. */
const MODIFIED_SCROLL_UP_KEYS: ReadonlySet<string> = new Set(["ArrowUp", "Home"]);

/**
 * Upstream `sg`'s "up": whether a key scrolls the transcript up. Shift+Tab counts wherever it is pressed, since the
 * focus it moves may scroll the transcript.
 */
export function keyScrollsUp(event: KeyboardEvent, scroller: Element): boolean
{
	if ((event.ctrlKey || event.altKey || event.metaKey) && !MODIFIED_SCROLL_UP_KEYS.has(event.key)) return false;
	if (event.key === "Tab") return event.shiftKey;
	const target = event.target;
	if (!(target instanceof Node) || (target !== scroller.ownerDocument.body && !scroller.contains(target)))
		return false;
	if (within(target, FOLLOW_EDITABLE_SELECTOR)) return false;
	return (
		event.key === "ArrowUp" ||
		event.key === "PageUp" ||
		event.key === "Home" ||
		(event.key === " " && event.shiftKey)
	);
}

/** Upstream `_9`: a press or key from a row carried outside the feed (the turn-mark outlet). */
export function pressOrKeyReleasesPin(event: Event): boolean
{
	if (keepsPin(event.target)) return false;
	if (event.type === "pointerdown") return true;
	return (
		event instanceof KeyboardEvent &&
		isActivationKey(event.key) &&
		!within(event.target, FORWARDED_EDITABLE_SELECTOR)
	);
}

/**
 * Upstream `k7`: a still primary click on plain transcript text re-pins after 500ms, unless the scroll moved, a
 * selection was made, the click landed elsewhere, or another press in the scroller came first. Call it before
 * releasing the pin. Returns the abort for a pending re-pin.
 */
export function armStillClickRepin(
	event: Pick<PointerEvent, "button" | "target" | "composedPath">,
	{
		isPinned,
		scroller,
		scrollTop,
		repin,
	}:
	{
		isPinned: () => boolean;
		scroller: Element;
		scrollTop: () => number;
		repin: () => void;
	},
): (() => void) | undefined
{
	const target = event.target;
	if (
		event.button !== 0 ||
		!isPinned() ||
		within(target, FOLLOW_REPIN_INTERACTIVE_SELECTOR) ||
		event.composedPath()[0] !== target
	)
		return undefined;
	const recorded = scrollTop();
	const controller = new AbortController();
	const {signal} = controller;
	const abort = () =>
	{
		controller.abort();
	};
	window.addEventListener(
		"click",
		(click) =>
		{
			if (click.target !== target)
			{
				abort();
				return;
			}
			const timer = setTimeout(() =>
			{
				abort();
				if (scroller.isConnected && scrollTop() === recorded && getSelection()?.isCollapsed !== false) repin();
			}, FOLLOW_REPIN_DELAY_MS);
			signal.addEventListener("abort", () =>
			{
				clearTimeout(timer);
			});
		},
		{
			capture: true,
			once: true,
			signal,
		},
	);
	window.addEventListener(
		"pointerdown",
		(press) =>
		{
			if (press.composedPath().includes(scroller)) abort();
		},
		{
			capture: true,
			signal,
		},
	);
	return abort;
}

/** Upstream `la`: the running status row's own toggle, not one of a step inside it. */
export function isRunningRowToggle(target: EventTarget | null): boolean
{
	if (!(target instanceof Element)) return false;
	const toggle = target.closest("[data-cds-row-toggle]");
	const status = toggle?.closest("[data-turn-status]");
	return (
		status != null &&
		status.nextElementSibling?.hasAttribute("data-focus-after-running-row") === true &&
		status.querySelector("[data-cds-row-toggle]") === toggle
	);
}

/**
 * Upstream `ua`: opening the running row from a view that follows the end keeps it there, though a press on any other row
 * releases follow. The second press of a double click keeps it too, whatever row the first one moved under the pointer.
 * Returns how to stop.
 */
export function followRunningRowPresses({
	scroller,
	isPinned,
	isCardDrawn,
	followEnd,
}: {
	scroller: Element;
	isPinned: () => boolean;
	isCardDrawn: () => boolean;
	followEnd: () => void;
}): () => void
{
	const controller = new AbortController();
	const {signal} = controller;
	let pressedWhilePinned = false;
	let repeatedWhilePinned = false;
	let opened: MouseEvent | undefined;
	let repeatUntil = Number.NEGATIVE_INFINITY;
	let frame: number | undefined;
	const onOpenedSpot = (event: MouseEvent) =>
		opened !== undefined &&
		Math.hypot(event.clientX - opened.clientX, event.clientY - opened.clientY) <= SAME_SPOT_PIXELS;
	const followNextFrame = () =>
	{
		if (frame !== undefined) cancelAnimationFrame(frame);
		frame = requestAnimationFrame(followEnd);
	};
	// On the document, so these read the pin before the feed's own press handler releases it.
	const options =
	{
		capture: true,
		passive: true,
		signal,
	};
	document.addEventListener(
		"pointerdown",
		(event) =>
		{
			repeatedWhilePinned = false;
			if (event.button === 0 && onOpenedSpot(event) && event.timeStamp < repeatUntil)
			{
				repeatedWhilePinned = isPinned();
				repeatUntil = event.timeStamp + MULTI_CLICK_MS;
				return;
			}
			pressedWhilePinned =
				event.pointerType !== "touch" &&
				event.target instanceof Element &&
				scroller.contains(event.target) &&
				isRunningRowToggle(event.target) &&
				isPinned() &&
				!isCardDrawn();
		},
		options,
	);
	document.addEventListener(
		"pointerup",
		(event) =>
		{
			if (repeatedWhilePinned && onOpenedSpot(event)) followNextFrame();
			repeatedWhilePinned = false;
		},
		options,
	);
	scroller.addEventListener(
		"click",
		(event) =>
		{
			if (!pressedWhilePinned || !(event instanceof PointerEvent)) return;
			if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
			// A click from the keyboard has no pointer type.
			if (event.pointerType === "touch" || event.pointerType === "") return;
			if (!isRunningRowToggle(event.target)) return;
			opened = event;
			repeatUntil = event.timeStamp + MULTI_CLICK_MS;
			swallowMultiClicks(scroller);
			followNextFrame();
		},
		{
			signal,
		},
	);
	return () =>
	{
		controller.abort();
		if (frame !== undefined) cancelAnimationFrame(frame);
	};
}

export interface TabFocusWatch
{
	/** Whether the Tab press still held down is what focused this element. */
	isTabFocus: (element: Element | null) => boolean;
	stop: () => void;
}

/** Upstream ca5deb7fc `r`. */
function startTabFocusWatch(document: Document): TabFocusWatch
{
	const controller = new AbortController();
	const {signal} = controller;
	const options =
	{
		capture: true,
		signal,
	};
	let press: KeyboardEvent | null = null;
	let focused: EventTarget | null = null;
	document.addEventListener(
		"keydown",
		(event) =>
		{
			press = event.key === "Tab" && !event.ctrlKey && !event.metaKey ? event : null;
			focused = null;
		},
		options,
	);
	document.addEventListener(
		"keyup",
		() =>
		{
			if (!within(document.activeElement, FOCUS_GUARD_SELECTOR)) press = null;
		},
		options,
	);
	document.addEventListener(
		"focusin",
		(event) =>
		{
			// A focus while the press is still being dispatched comes from a key handler, not from the browser's Tab.
			if (press?.eventPhase !== Event.NONE || within(event.target, FOCUS_GUARD_SELECTOR)) return;
			focused ??= event.target;
		},
		options,
	);
	document.defaultView?.addEventListener(
		"blur",
		() =>
		{
			press = null;
		},
		{
			signal,
		},
	);
	return {
		isTabFocus: (element) => press !== null && !press.defaultPrevented && element !== null && element === focused,
		stop: () =>
		{
			controller.abort();
		},
	};
}

const tabFocusWatches = new WeakMap<
	Document,
	{
		users: number;
		watch: TabFocusWatch;
	}
>();

/** Upstream `k6`: tells Tab focus from any other focus. Every caller for a document shares one set of listeners. */
export function watchTabFocus(document: Document): TabFocusWatch
{
	const shared = tabFocusWatches.get(document) ??
	{
		users: 0,
		watch: startTabFocusWatch(document),
	};
	tabFocusWatches.set(document, shared);
	shared.users += 1;
	let stopped = false;
	return {
		isTabFocus: shared.watch.isTabFocus,
		stop: () =>
		{
			if (stopped) return;
			stopped = true;
			shared.users -= 1;
			if (shared.users > 0) return;
			shared.watch.stop();
			tabFocusWatches.delete(document);
		},
	};
}

type FocusableElement = HTMLElement | SVGElement;

function isFocusable(target: EventTarget | null): target is FocusableElement
{
	return target instanceof HTMLElement || target instanceof SVGElement;
}

function acceptsFocus(element: FocusableElement): boolean
{
	return (
		(element.getAttribute("tabindex") === null || element.tabIndex >= 0) &&
		!element.matches(":disabled") &&
		// jsdom lacks checkVisibility.
		(typeof element.checkVisibility !== "function" ||
			element.checkVisibility(
				{
					visibilityProperty: true,
				},
			))
	);
}

/**
 * Upstream `M6`: focus coming into a transcript that follows the end. Tab focus keeps following: it scrolls to the end,
 * and moves to the last article or control in view there when its own target would be out of view. Any other focus
 * releases follow, unless it is in or below the last article and in view at the end. Without `tabPresses`, every focus
 * counts as Tab focus. Returns whether it moved the focus elsewhere.
 */
export function focusEntersPinnedTranscript(
	event: FocusEvent,
	{
		scroller,
		pointerDownAt,
		tabPresses,
		isPinned,
		scrollToTail,
		setPinned,
	}:
	{
		scroller: Element;
		/** `performance.now()` at the last press in the transcript. */
		pointerDownAt: number;
		tabPresses: Pick<TabFocusWatch, "isTabFocus"> | null;
		isPinned: () => boolean;
		scrollToTail: () => void;
		setPinned: (pinned: boolean) => void;
	},
): boolean
{
	const {target, relatedTarget: from} = event;
	if (!isPinned() || !isFocusable(target) || !(from instanceof Element)) return false;
	const inTranscript = (element: Element) =>
		element !== scroller && scroller.contains(element) && !within(element, DOCK_SELECTOR);
	if (!inTranscript(target) || inTranscript(from)) return false;
	const byTab = tabPresses === null || tabPresses.isTabFocus(target);
	if (!byTab && target.matches(FOCUS_GUARD_SELECTOR)) return false;
	if (performance.now() - pointerDownAt < PRESS_FOCUS_MS) return false;
	const distanceToTail = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
	if (byTab && distanceToTail <= AT_TAIL_PIXELS) return false;

	// Where things would be once scrolled to the end.
	const view = scroller.getBoundingClientRect();
	const overlapsTailView = (element: Element) =>
	{
		const {top, bottom} = element.getBoundingClientRect();
		return bottom - distanceToTail > view.top && top - distanceToTail < view.bottom;
	};
	const insideTailView = (element: Element) =>
	{
		const {top, bottom} = element.getBoundingClientRect();
		return top - distanceToTail >= view.top && bottom - distanceToTail <= view.bottom;
	};
	const articles = [...scroller.querySelectorAll<FocusableElement>(ARTICLE_SELECTOR)];

	if (!byTab)
	{
		const last = articles.at(-1);
		const inOrBelowLast =
			last !== undefined &&
			(last.contains(target) || (last.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0);
		const inView = target.matches(ARTICLE_SELECTOR) ? overlapsTailView : insideTailView;
		if (!inOrBelowLast || !inView(target)) setPinned(false);
		return false;
	}

	const canHoldFocus = (element: FocusableElement) =>
		inTranscript(element) && acceptsFocus(element) && insideTailView(element);
	const holder = canHoldFocus(target)
		? target
		: (articles.findLast(overlapsTailView) ??
			[...scroller.querySelectorAll<FocusableElement>(FOCUSABLE_SELECTOR)].findLast(canHoldFocus));
	if (holder === undefined)
	{
		setPinned(false);
		return false;
	}
	scrollToTail();
	if (holder === target) return false;
	event.stopPropagation();
	holder.focus(
		{
			preventScroll: true,
		},
	);
	return true;
}
