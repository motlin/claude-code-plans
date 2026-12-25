import {Popover} from "@base-ui/react/popover";
import {useId, useRef} from "react";

import {INFO_TIP_POPUP_CLASS} from "./ui/info-tip";

interface SessionNoticeAction
{
	label: string;
	onAction: () => void;
	/** The action is under way: its link is disabled until it settles. */
	busy?: boolean;
}

export interface SessionNotice
{
	message: string;
	/** Explains the message in a popover, on hover or click. */
	detail?: string;
	actions: SessionNoticeAction[];
	focusComposer: () => void;
}

/** Upstream's trigger, `rounded` as the cds radius. */
const TRIGGER_CLASS =
	"cds-reset rounded text-start outline-none focus-visible:outline-hidden focus-visible:shadow-focus";

/** Upstream `ZN` (c1c1ec7b9): a notice about the session as the transcript's closing line, with text-link actions. */
export function SessionNoticeLine({message, detail, actions, focusComposer}: SessionNotice)
{
	const rootRef = useRef<HTMLDivElement>(null);
	const sentenceId = useId();
	return (
		<div
			ref={rootRef}
			data-transcript-keeps-pin=""
			data-find-omitted=""
			className="epitaxy-hint-fade-in flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-footnote"
		>
			<span
				id={sentenceId}
				role="status"
				aria-live="polite"
				aria-atomic="true"
				className="min-w-0 text-secondary"
			>
				{detail === undefined ? (
					message
				) : (
					<Popover.Root>
						<Popover.Trigger type="button" openOnHover delay={300} className={TRIGGER_CLASS}>
							{message}
						</Popover.Trigger>
						<Popover.Portal>
							<Popover.Positioner side="top" align="start" sideOffset={6} className="z-[120]">
								<Popover.Popup aria-labelledby={sentenceId} className={INFO_TIP_POPUP_CLASS}>
									<div className="px-2 py-1.5 min-w-0 break-words">
										<Popover.Description className="text-footnote">{detail}</Popover.Description>
									</div>
								</Popover.Popup>
							</Popover.Positioner>
						</Popover.Portal>
					</Popover.Root>
				)}
			</span>
			{actions.map(({label, onAction, busy = false}, index) => (
				<span key={label} className="inline-flex shrink-0 items-baseline gap-x-1.5">
					{index > 0 && (
						<span aria-hidden="true" className="text-secondary select-none">
							{" · "}
						</span>
					)}
					<button
						type="button"
						data-cds="TextLink"
						disabled={busy}
						aria-busy={busy ? true : undefined}
						aria-describedby={sentenceId}
						className={`cds-reset text-link inline ${busy ? "cursor-default opacity-disabled" : "cursor-pointer"} shrink-0`}
						onClick={() =>
						{
							// Upstream moves focus first so it isn't stranded when the line unmounts.
							if (rootRef.current?.contains(document.activeElement) === true) focusComposer();
							onAction();
						}}
					>
						{label}
					</button>
				</span>
			))}
		</div>
	);
}
