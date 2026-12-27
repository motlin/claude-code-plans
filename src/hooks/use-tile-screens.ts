import {useCallback, useEffect, useRef, useState, type FocusEvent, type RefObject, type UIEvent} from "react";

import {swallow, swallowHeldKey} from "../lib/held-key";
import {isAnotherOverlayOpen} from "../lib/overlay";
import type {TileId} from "../lib/pane-layout";
import {isEditableTarget} from "../lib/shortcuts/match";

/** A pane someone opened. A new object asks again, so opening an open pane scrolls back to it. */
export interface AskedForTile
{
	tileId: TileId;
}

interface TileScreens
{
	scrollerRef: RefObject<HTMLDivElement | null>;
	/** Where the chat is while less than half of it is on screen, else null. */
	chatIs: "above" | "below" | null;
	showChat: () => void;
	onFocus: (event: FocusEvent<HTMLDivElement>) => void;
	onScroll: (event: UIEvent<HTMLDivElement>) => void;
}

function slotOf(tileId: TileId, scroller: Element): Element | null
{
	return scroller.querySelector(`[data-tile-slot="${CSS.escape(tileId)}"]:not([inert])`);
}

/** Upstream `b9`: less than half of the tile is on screen. */
function mostlyOffScreen(slot: Element, scroller: Element): boolean
{
	const tile = slot.getBoundingClientRect();
	const view = scroller.getBoundingClientRect();
	const shown = Math.min(tile.bottom, view.bottom) - Math.max(tile.top, view.top);
	return view.height > 0 && shown < tile.height / 2;
}

/** Upstream `ktt`: none of the tile is on screen. */
function offScreen(slot: Element, scroller: Element): boolean
{
	const tile = slot.getBoundingClientRect();
	const view = scroller.getBoundingClientRect();
	return view.height > 0 && (tile.bottom < view.top + 1 || tile.top > view.bottom - 1);
}

function chatPosition(scroller: Element): TileScreens["chatIs"]
{
	const chat = slotOf("chat", scroller);
	if (chat === null || !mostlyOffScreen(chat, scroller)) return null;
	return chat.getBoundingClientRect().top < scroller.getBoundingClientRect().top ? "above" : "below";
}

/**
 * Upstream cc43287c9 `Ott`: the scroller of a phone's full-height tile screens. A pane someone opens is scrolled to and
 * kept in view through resizes until the next press, key or wheel; another session starts at its chat; and focus, Enter
 * or typing in a tile that is off screen shows the tile first. Escape goes back to an off-screen chat.
 * An Enter, Space or Escape that scrolled does nothing more until it is let go.
 */
export function useTileScreens(screens: number, sessionId: string | null, askedFor: AskedForTile | null): TileScreens
{
	const scrollerRef = useRef<HTMLDivElement>(null);
	const [chatIs, setChatIs] = useState<TileScreens["chatIs"]>(null);
	const pinnedRef = useRef<Element | null>(null);
	const viewRef = useRef(
		{
			height: 0,
			top: 0,
		},
	);
	const settledRef = useRef(
		{
			screens: 1,
			sessionId,
			askedFor,
		},
	);
	const stacked = screens > 1;

	const read = useCallback((scroller: Element) =>
	{
		viewRef.current =
		{
			height: scroller.clientHeight,
			top: scroller.scrollTop,
		};
		setChatIs(chatPosition(scroller));
	}, []);
	const show = useCallback(
		(slot: Element | null, scroller: Element) =>
		{
			if (slot?.isConnected !== true) return;
			scroller.scrollTop += slot.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
			read(scroller);
		},
		[read],
	);
	const showFocused = useCallback(
		(focused: Element | null, scroller: Element) =>
		{
			const slot = focused?.closest("[data-tile-slot]") ?? null;
			if (slot !== null && scroller.contains(slot) && offScreen(slot, scroller)) show(slot, scroller);
		},
		[show],
	);

	useEffect(() =>
	{
		const frame = requestAnimationFrame(() =>
		{
			const settled = settledRef.current;
			settledRef.current =
			{
				screens,
				sessionId,
				askedFor,
			};
			const scroller = scrollerRef.current;
			if (!stacked || scroller === null) return;
			const asked = askedFor !== null && askedFor !== settled.askedFor ? slotOf(askedFor.tileId, scroller) : null;
			const switched = settled.sessionId !== sessionId;
			if (asked !== null) pinnedRef.current = asked;
			else if (switched || settled.screens < 2)
			{
				pinnedRef.current = null;
				if (switched) show(slotOf("chat", scroller), scroller);
				showFocused(scroller.ownerDocument.activeElement, scroller);
			}
			show(pinnedRef.current, scroller);
			read(scroller);
		});
		return () =>
		{
			cancelAnimationFrame(frame);
		};
	}, [screens, stacked, sessionId, askedFor, show, showFocused, read]);

	useEffect(() =>
	{
		const scroller = scrollerRef.current;
		if (!stacked || scroller === null) return undefined;
		const doc = scroller.ownerDocument;
		const unpin = () =>
		{
			pinnedRef.current = null;
		};
		const hiddenChatForEscape = (): Element | null =>
		{
			const chat = slotOf("chat", scroller);
			if (chat === null || !mostlyOffScreen(chat, scroller)) return null;
			const active = doc.activeElement;
			const listens =
				active === null ||
				active === doc.body ||
				(scroller.contains(active) && active.closest("[data-pane-root]") === null);
			if (!listens || isAnotherOverlayOpen(doc)) return null;
			return doc.querySelector("[data-find-in-page-bar]") === null ? chat : null;
		};
		const onKeyDown = (event: KeyboardEvent) =>
		{
			if (!event.repeat) unpin();
			if (event.isComposing) return;
			const active = doc.activeElement;
			const slot = scroller.contains(active) ? (active?.closest("[data-tile-slot]") ?? null) : null;
			const unseen = slot !== null && mostlyOffScreen(slot, scroller) ? slot : null;
			const editable = isEditableTarget(active);
			if (unseen !== null && (event.key === "Enter" || (event.key === " " && !editable)))
			{
				// An answer or a send nobody can see only brings its tile into view.
				swallow(event);
				if (event.repeat) return;
				swallowHeldKey(event.key);
				show(unseen, scroller);
				return;
			}
			if (unseen !== null && editable && event.key.length === 1 && !event.metaKey && !event.ctrlKey)
				show(unseen, scroller);
			const chat = event.key === "Escape" && !event.defaultPrevented ? hiddenChatForEscape() : null;
			if (chat === null) return;
			swallow(event);
			swallowHeldKey(event.key);
			show(chat, scroller);
		};
		const passive =
		{
			capture: true,
			passive: true,
		};
		doc.addEventListener("keydown", onKeyDown, true);
		doc.addEventListener("pointerdown", unpin, passive);
		doc.addEventListener("wheel", unpin, passive);
		const observer =
			typeof ResizeObserver === "undefined"
				? null
				: new ResizeObserver(() =>
					{
						const {height, top} = viewRef.current;
						if (pinnedRef.current !== null) show(pinnedRef.current, scroller);
						else if (height > 0 && height !== scroller.clientHeight)
							scroller.scrollTop = (top * scroller.clientHeight) / height;
						read(scroller);
					});
		observer?.observe(scroller);
		return () =>
		{
			doc.removeEventListener("keydown", onKeyDown, true);
			doc.removeEventListener("pointerdown", unpin, passive);
			doc.removeEventListener("wheel", unpin, passive);
			observer?.disconnect();
			unpin();
			setChatIs(null);
		};
	}, [stacked, show, read]);

	const showChat = useCallback(() =>
	{
		const scroller = scrollerRef.current;
		if (scroller !== null) show(slotOf("chat", scroller), scroller);
	}, [show]);
	const onFocus = useCallback(
		(event: FocusEvent<HTMLDivElement>) =>
		{
			if (stacked && pinnedRef.current === null) showFocused(event.target, event.currentTarget);
		},
		[stacked, showFocused],
	);
	const onScroll = useCallback(
		(event: UIEvent<HTMLDivElement>) =>
		{
			const scroller = event.currentTarget;
			if (!stacked || event.target !== scroller) return;
			// A scroll that comes with a new height is the browser's clamp; the resize observer restores the place.
			if (scroller.clientHeight === viewRef.current.height) read(scroller);
			else setChatIs(chatPosition(scroller));
		},
		[stacked, read],
	);

	return {
		scrollerRef,
		chatIs,
		showChat,
		onFocus,
		onScroll,
	};
}
