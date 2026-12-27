import {createContext, useCallback, useContext, useId, useMemo, useRef, useState, type RefObject} from "react";

import {setSessionRailShown, useSessionRailShown} from "../../lib/session-rail-store";
import {usePhoneSheet} from "../../lib/use-phone-sheet";
import {useOptionalPaneHost} from "../panes/pane-host-context";
import {railFit, railFits, type RailFit} from "./rail-fit";

/** The chat tile's measured width and the raised overlay it falls back to when the rail doesn't fit. */
export interface SessionRailFit
{
	/** The tile's fit band, undefined until measured with a laid-out width (so SSR docks by the pref alone). */
	band: RailFit | undefined;
	measureRef: (node: HTMLElement | null) => void;
	/** Whether the loading frame, which has no pane host, seats the session's saved panes beside the chat. */
	pendingPanes: boolean;
	/** Upstream's raised overlay: local, never the persisted rail flag. */
	raised: boolean;
	/** Raises or lowers the overlay; a raise focuses it only when `focusOnOpen` is true (a keyboard or menu open, not a mouse click or a command). */
	setRaised: (raised: boolean, focusOnOpen?: boolean) => void;
	/** Whether the overlay takes focus when it opens: a keyboard or menu raise does; a mouse click or a command doesn't. */
	focusOnOpen: boolean;
	/** Upstream's `yq`: a command raised the overlay over a rail that fits but is hidden (or swapped out, or off on a phone). */
	commandRaised: boolean;
	setCommandRaised: (raised: boolean) => void;
	overlayId: string;
	toggleRef: RefObject<HTMLButtonElement | null>;
}

export const SessionRailFitContext = createContext<SessionRailFit | null>(null);

/** Owns one chat tile's fit state; attach `measureRef` to the tile root and provide the result. */
export function useSessionRailFitState(pendingPanes = false): SessionRailFit
{
	const [band, setBand] = useState<RailFit>();
	const [raised, setRaisedState] = useState(false);
	const [focusOnOpen, setFocusOnOpen] = useState(true);
	const [commandRaised, setCommandRaised] = useState(false);
	const setRaised = useCallback((next: boolean, focus = true) =>
	{
		setRaisedState(next);
		if (next) setFocusOnOpen(focus);
	}, []);
	const overlayId = useId();
	const toggleRef = useRef<HTMLButtonElement>(null);
	const observer = useRef<ResizeObserver>(null);
	const measureRef = useCallback((node: HTMLElement | null) =>
	{
		observer.current?.disconnect();
		observer.current = null;
		if (node === null || typeof ResizeObserver === "undefined") return;
		const measure = () =>
		{
			// Only the band is state, so resizing within one doesn't re-render the tile.
			const {width} = node.getBoundingClientRect();
			setBand(width > 0 ? railFit(width) : undefined);
		};
		measure();
		observer.current = new ResizeObserver(measure);
		observer.current.observe(node);
	}, []);
	return useMemo(
		() => (
		{
			band,
			measureRef,
			pendingPanes,
			raised,
			setRaised,
			focusOnOpen,
			commandRaised,
			setCommandRaised,
			overlayId,
			toggleRef,
		}),
		[band, measureRef, pendingPanes, raised, setRaised, focusOnOpen, commandRaised, overlayId],
	);
}

/** Whether side panes sit beside the chat: the host's open ones, or while the session loads its saved ones. */
function useHasSidePanes(): boolean
{
	const fit = useContext(SessionRailFitContext);
	const host = useOptionalPaneHost();
	return host === null ? fit?.pendingPanes === true : host.openKinds.length > 0;
}

/**
 * The fit state while the rail can't dock in the chat tile (upstream: under 640px, or
 * 800px beside a pane), so the toggle raises an overlay instead; null while it docks by the
 * pref, unmeasured, or on a phone, where the pref floats it over the transcript.
 */
export function useSessionRailRaise(): SessionRailFit | null
{
	const fit = useContext(SessionRailFitContext);
	const hasPanes = useHasSidePanes();
	const phone = usePhoneSheet();
	if (fit?.band === undefined || phone) return null;
	return railFits(fit.band, hasPanes) ? null : fit;
}

/**
 * Whether the rail fits beside the open panes (upstream: the chat tile ≥800px).
 * Unmeasured or on a phone, a pane and the rail share the right side, so the pane swaps the
 * rail out.
 */
function useSessionRailBesidePanes(): boolean
{
	const fit = useContext(SessionRailFitContext);
	const hasPanes = useHasSidePanes();
	const phone = usePhoneSheet();
	return !hasPanes || (fit?.band === "beside-pane" && !phone);
}

/** Whether the rail shows: toggled on and not swapped out by an open pane it doesn't fit beside. */
export function useSessionRailVisible(): boolean
{
	const shown = useSessionRailShown();
	const besidePanes = useSessionRailBesidePanes();
	return shown && besidePanes;
}

/** Shows or hides the persisted rail, closing the panes it would otherwise be swapped out by. */
export function useSetSessionRailShown(): (shown: boolean) => void
{
	const besidePanes = useSessionRailBesidePanes();
	const host = useOptionalPaneHost();
	return (shown) =>
	{
		if (shown && !besidePanes) host?.closePane(...host.openKinds);
		setSessionRailShown(shown);
	};
}

/** Whether the rail docks beside the chat: visible, fitting the tile, and not on a phone (where it floats instead). */
export function useSessionRailDocked(): boolean
{
	const visible = useSessionRailVisible();
	const raise = useSessionRailRaise();
	const phone = usePhoneSheet();
	return visible && raise === null && !phone;
}
