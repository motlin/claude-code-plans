import {EDITABLE_SELECTOR} from "./overlay-focus";
import {viewOf} from "./view-of";

/*
 * How focus reached an element, judged by the last key or pointer press: upstream's cds handed-back focus tracker
 * (shared-frame `ia`/`wx`) and Base UI's Mac Safari keyboard modality (vendor-frame `useFocus`).
 */

/** Upstream `uW`: the keys that close a menu or dialog, or press its item, and so hand focus back. */
const DISMISSING_KEYS = new Set(["Escape", "Enter", " "]);

/** jsdom can't make trusted events and isn't Safari, so tests replace these. */
export const lastInputSeams =
{
	isTrusted: (event: Event): boolean => event.isTrusted,
	/** Base UI's `os.mac && engine.webkit`: an iPad also says Macintosh, but has touch points. */
	isMacSafari: (): boolean =>
		/macintosh/i.test(navigator.userAgent) &&
		navigator.maxTouchPoints <= 1 &&
		CSS.supports("-webkit-backdrop-filter:none"),
};

interface LastInput
{
	/** A key or pointer press was seen since the window last lost focus. */
	observed: boolean;
	/** That press was a pointer press, Escape, Enter or Space. */
	dismissing: boolean;
}

const lastInputs = new WeakMap<Document, LastInput>();

/** Upstream `ia`: watches the document's key and pointer presses, once and for the page's life. */
export function trackLastInput(doc: Document): void
{
	const win = doc.defaultView;
	if (win === null || lastInputs.has(doc)) return;
	const last: LastInput =
	{
		observed: false,
		dismissing: false,
	};
	lastInputs.set(doc, last);
	win.addEventListener(
		"keydown",
		(event) =>
		{
			if (!lastInputSeams.isTrusted(event)) return;
			last.observed = true;
			last.dismissing = !event.isComposing && DISMISSING_KEYS.has(event.key);
		},
		true,
	);
	win.addEventListener(
		"pointerdown",
		(event) =>
		{
			if (!lastInputSeams.isTrusted(event)) return;
			last.observed = true;
			last.dismissing = true;
		},
		true,
	);
	win.addEventListener("blur", () =>
	{
		last.observed = false;
		last.dismissing = false;
	});
}

/** Upstream `wx`: focus that came from no element right after a dismissing press, e.g. from a menu that Escape closed. */
export function isHandedBackFocus(event: FocusEvent): boolean
{
	if (event.relatedTarget !== null || !(event.target instanceof viewOf(event.target).Element)) return false;
	const last = lastInputs.get(event.target.ownerDocument);
	return last !== undefined && last.observed && last.dismissing;
}

/** Whether the last press was a key; true until the first press, as in Base UI. */
export interface KeyboardModality
{
	current: boolean;
}

/** Base UI's per-trigger modality, which it only watches in Mac Safari. Returns what stops watching. */
export function watchKeyboardModality(win: Window & typeof globalThis, modality: KeyboardModality): () => void
{
	const controller = new win.AbortController();
	const options =
	{
		signal: controller.signal,
		capture: true,
	};
	win.addEventListener(
		"keydown",
		() =>
		{
			modality.current = true;
		},
		options,
	);
	win.addEventListener(
		"pointerdown",
		() =>
		{
			modality.current = false;
		},
		options,
	);
	return () =>
	{
		controller.abort();
	};
}

/**
 * Base UI's focus gate: `:focus-visible`, except that in Mac Safari focus from outside the page's elements counts
 * after a key press, or in a text field.
 */
export function isVisibleFocus(event: FocusEvent, modality: KeyboardModality): boolean
{
	if (!(event.target instanceof viewOf(event.target).Element)) return false;
	if (event.relatedTarget === null && lastInputSeams.isMacSafari())
		return modality.current || event.target.matches(EDITABLE_SELECTOR);
	return event.target.matches(":focus-visible");
}
