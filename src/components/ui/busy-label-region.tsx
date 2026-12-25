import {type RefObject, useEffect, useLayoutEffect, useRef} from "react";

/** Upstream's pause between adding the empty region and filling it: screen readers only announce a change to a region they already know. */
const ANNOUNCE_DELAY_MS = 100;

/**
 * Upstream's busy-label announcer (`w5`): while mounted, a polite live region outside the button that says `label`,
 * so a busy button keeps its own name. It goes in the anchor's `<dialog>` when it has one, since the rest of the page
 * is inert behind a modal, and otherwise on the body.
 */
export function BusyLabelRegion({label, anchor}: {label: string; anchor: RefObject<HTMLElement | null>}): null
{
	const textRef = useRef<HTMLSpanElement | null>(null);
	const labelRef = useRef(label);

	useLayoutEffect(() =>
	{
		labelRef.current = label;
		const text = textRef.current;
		if (text !== null && text.textContent !== "") text.textContent = label;
	}, [label]);

	useEffect(() =>
	{
		const element = anchor.current;
		if (element === null) return undefined;
		const region = element.ownerDocument.createElement("span");
		region.setAttribute("role", "status");
		region.setAttribute("aria-live", "polite");
		region.className = "sr-only";
		const lang = element.closest("[lang]")?.getAttribute("lang");
		if (lang) region.lang = lang;
		const text = element.ownerDocument.createElement("span");
		text.setAttribute("aria-live", "polite");
		text.setAttribute("aria-atomic", "true");
		region.append(text);
		(element.closest("dialog") ?? element.ownerDocument.body).append(region);
		textRef.current = text;
		const timer = setTimeout(() =>
		{
			text.textContent = labelRef.current;
		}, ANNOUNCE_DELAY_MS);
		return () =>
		{
			clearTimeout(timer);
			region.remove();
			textRef.current = null;
		};
	}, [anchor]);

	return null;
}
