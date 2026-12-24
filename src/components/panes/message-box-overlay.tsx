import {useLayoutEffect, useState} from "react";

import {useReducedMotion} from "../../lib/reduced-motion";
import {workingLineActivity} from "../../lib/working-mark-activity";
import {Icon} from "../ui/icon";
import {WorkingMark} from "../working-mark";
import type {FloatingBoxPhase} from "./floating-box-state";

export interface FloatingBoxView
{
	phase: FloatingBoxPhase;
	/** The session is working on a turn. */
	busy: boolean;
}

/** The part of the message box's dock the overlay needs. */
interface FloatingBoxDock
{
	readonly overlayRef: (cell: HTMLDivElement | null) => () => void;
	/** Watches the floated box until the cleanup runs, reporting each view, the first one at once. */
	readonly float: (onView: (view: FloatingBoxView) => void) => () => void;
}

/** Upstream's `[data-box-over]`: the message box's cell over an expanded pane, with its state marks and its face. */
export function MessageBoxOverlay({dock}: {dock: FloatingBoxDock})
{
	const [view, setView] = useState<FloatingBoxView | null>(null);
	// A layout effect, so a resting box paints as the pill from its first frame.
	useLayoutEffect(() => dock.float(setView), [dock]);
	const rests = view?.phase === "rests";
	return (
		<div
			data-box-over=""
			data-box-rests={rests ? "" : undefined}
			data-box-idle={rests ? "" : undefined}
			data-box-holds={view?.phase === "holds" ? "" : undefined}
			className="contents"
		>
			<div ref={dock.overlayRef} className="contents" />
			{rests && <BoxFace busy={view.busy} />}
		</div>
	);
}

/** Upstream's `[data-box-face]`: the idle pill's icon and label, over the clipped composer. */
function BoxFace({busy}: {busy: boolean})
{
	const reduceMotion = useReducedMotion();
	return (
		<span
			aria-hidden="true"
			data-box-face=""
			className="flex items-center gap-2.5 ps-3.5 pe-[calc(var(--cds-h-control)+--spacing(2))] text-body text-secondary"
		>
			{busy ? (
				<WorkingMark activity={workingLineActivity(false)} animated={!reduceMotion} />
			) : (
				<Icon name="Chats" />
			)}
			<span className="truncate">{busy ? "Working…" : "Ask Claude"}</span>
		</span>
	);
}
