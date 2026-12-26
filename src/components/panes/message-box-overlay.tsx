import {type KeyboardEvent, type MouseEvent, useLayoutEffect, useRef, useState} from "react";

import {type BoxHidden, isBoxHidden, loadBoxHidden, saveBoxHidden} from "../../lib/box-hidden-store";
import {type PaneId, paneKindOf} from "../../lib/pane-layout";
import {useReducedMotion} from "../../lib/reduced-motion";
import {workingLineActivity} from "../../lib/working-mark-activity";
import {CdsButton} from "../ui/button";
import {Icon} from "../ui/icon";
import {Tooltip} from "../ui/tooltip";
import {WorkingMark} from "../working-mark";
import {boxFaceLabel, useBoxFile} from "./box-file-label";
import type {FloatingBoxPhase} from "./floating-box-state";
import {isFilePane} from "./pane-host-context";

export interface FloatingBoxView
{
	phase: FloatingBoxPhase;
	/** The session is working on a turn. */
	busy: boolean;
	/** A reply landed while the chat was hidden. */
	newReply: boolean;
}

/** Upstream's note, on the face and as the tab's description. */
const NEW_REPLY_NOTE = "New reply";

/** The part of the message box's dock the overlay needs. */
interface FloatingBoxDock
{
	readonly overlayRef: (cell: HTMLDivElement | null) => () => void;
	/** Watches the floated box until the cleanup runs, reporting each view, the first one at once. */
	readonly float: (onView: (view: FloatingBoxView) => void) => () => void;
	readonly focusEditor: () => void;
	readonly acknowledge: () => void;
}

/** Upstream's `[data-box-over]`: the message box's cell over an expanded pane, with its state marks, face and tab. */
export function MessageBoxOverlay({dock, kind}: {dock: FloatingBoxDock; kind: PaneId})
{
	const [stored, setStored] = useState<BoxHidden>(loadBoxHidden);
	const overRef = useRef<HTMLDivElement>(null);
	const [view, setView] = useState<FloatingBoxView | null>(null);
	// A layout effect, so a resting box paints as the pill from its first frame.
	useLayoutEffect(() => dock.float(setView), [dock]);
	const label = boxFaceLabel(useBoxFile(kind));
	const rests = view?.phase === "rests";
	const note = view?.newReply === true ? NEW_REPLY_NOTE : undefined;
	const tucked = (rests || view?.phase === "holds") && isBoxHidden(stored, paneKindOf(kind));
	// Upstream: with the box out of the way, the pane's scroller only clears the line.
	useLayoutEffect(() =>
	{
		const root = overRef.current?.closest<HTMLElement>("[data-box-floats]");
		if (!tucked || root === null || root === undefined) return undefined;
		root.style.setProperty("--box-line-room", "2rem");
		return () =>
		{
			root.style.removeProperty("--box-line-room");
		};
	}, [tucked]);
	return (
		<div
			ref={overRef}
			data-box-over=""
			data-box-wide={isFilePane(kind) ? "" : undefined}
			data-box-rests={rests ? "" : undefined}
			data-box-idle={rests ? "" : undefined}
			data-box-holds={view?.phase === "holds" ? "" : undefined}
			data-box-tucked={tucked ? "" : undefined}
			className="contents"
		>
			<div ref={dock.overlayRef} className="contents" />
			{rests && <BoxFace busy={view.busy} note={note} label={label} />}
			{view !== null && view.phase !== "card" && (
				<BoxTab
					tucked={tucked}
					note={note}
					onToggle={() =>
					{
						setStored(saveBoxHidden(paneKindOf(kind), !tucked));
						dock.acknowledge();
					}}
					focusEditor={dock.focusEditor}
				/>
			)}
		</div>
	);
}

/** The tab button inside the `contents` trigger span, which has no box of its own to place the tip against. */
function firstChild(trigger: HTMLElement): Element | null
{
	return trigger.firstElementChild;
}

/** Upstream's `[data-box-tab]`: the line under the box that tucks it away and brings it back. */
function BoxTab({
	tucked,
	note,
	onToggle,
	focusEditor,
}: {
	tucked: boolean;
	note: string | undefined;
	onToggle: () => void;
	focusEditor: () => void;
})
{
	const toggle = (event: MouseEvent<HTMLButtonElement>) =>
	{
		const tab = event.currentTarget;
		// Safari leaves a clicked button unfocused.
		tab.focus();
		onToggle();
		// A pointer that brings the box back goes on to type in it; a keyboard stays on the tab.
		if (tucked && !tab.matches(":focus-visible")) focusEditor();
	};
	const typeInBox = (event: KeyboardEvent) =>
	{
		const {key, metaKey, ctrlKey, altKey} = event;
		if (key.trim().length === 1 && !metaKey && !ctrlKey && !altKey) focusEditor();
	};
	return (
		<span data-box-tab="">
			<Tooltip content="Message box" describeAnchor={false} placeOver={firstChild}>
				{/* Upstream's span, which also keeps the tooltip from reading `aria-expanded` as an open menu. */}
				<span className="contents">
					<CdsButton
						variant="ghost"
						size="xxs"
						iconOnly
						icon={
							<span className="relative flex items-center">
								<span data-box-line="" />
								{tucked && note !== undefined && (
									<span className="absolute start-full ms-1.5 flex rounded-full bg-surface-popover p-px">
										<span className="size-1.5 rounded-full bg-fill-accent" />
									</span>
								)}
							</span>
						}
						aria-label="Message box"
						aria-description={note}
						aria-expanded={!tucked}
						className="w-18"
						onClick={toggle}
						onKeyDown={typeInBox}
					/>
				</span>
			</Tooltip>
		</span>
	);
}

/** Upstream's `[data-box-face]`: the idle pill's icon and label, over the clipped composer. */
function BoxFace({busy, note, label}: {busy: boolean; note: string | undefined; label: string})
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
			<span className="truncate">{note ?? (busy ? "Working…" : label)}</span>
		</span>
	);
}
