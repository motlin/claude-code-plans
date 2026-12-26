import {CdsButton} from "./ui/button";
import {Icon} from "./ui/icon";
import {Tooltip} from "./ui/tooltip";

/** Upstream's `+ZLTl3`. */
const STOP_TASK_LABEL = "Stop this task";
/** Upstream's busy label and the status text a stopping row shows in place of its elapsed time. */
export const STOPPING_LABEL = "Stopping…";
/** Upstream's `V02rUv`: what a loop's row reads until Claude cancels it. */
export const STOP_REQUESTED_LABEL = "Stop requested…";

/**
 * Upstream's per-task Stop: a cds Button, size xs, iconOnly with the StopFilled glyph at sm (16px), busy while the
 * stop is in flight. The pane draws it secondary, the rail ghost and flush to the row's end (cds `flush: "end"`, a
 * -4px end margin); both open its tooltip on the left.
 * A double-click stops once (`detail <= 1`), and the press never reaches the row around it.
 */
export function BackgroundTaskStopButton({
	variant,
	flushEnd = false,
	busy,
	label,
	describedBy,
	onStop,
}: {
	variant: "secondary" | "ghost";
	/** Pull the button 4px past the row's end padding, as cds `flush: "end"` does for an xs control. */
	flushEnd?: boolean;
	busy: boolean;
	/** Names the button and its tooltip, busy or not, in place of the task's own labels. */
	label?: string;
	/** The row title's id, which upstream's button points `aria-describedby` at. */
	describedBy?: string;
	onStop: () => void;
})
{
	return (
		<Tooltip content={label ?? (busy ? STOPPING_LABEL : STOP_TASK_LABEL)} side="left">
			<CdsButton
				variant={variant}
				size="xs"
				iconOnly
				icon={<Icon name="StopFilled" size="sm" />}
				busy={busy}
				busyLabel={STOPPING_LABEL}
				aria-label={label ?? STOP_TASK_LABEL}
				aria-describedby={describedBy}
				onClick={(event) =>
				{
					event.stopPropagation();
					if (event.detail > 1) return;
					onStop();
				}}
				className={flushEnd ? "-me-1" : undefined}
			/>
		</Tooltip>
	);
}
