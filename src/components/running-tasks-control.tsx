import {useOptionalPaneHost} from "./panes/pane-host-context";
import {CdsButton} from "./ui/button";

/** Upstream's `flush="both"`: the label sits on the line's edges, its pad hanging outside. */
const FLUSH_BOTH = "mx-outset [--cds-outset-x:min(var(--cds-pad-md),var(--cds-button-pad-max,var(--cds-pad-md)))]";

/**
 * Upstream's "N running tasks" ghost button (`RCe`), in the ink and type size of the working line it is drawn in
 * while a turn runs, with a taller hit area; it opens the Background tasks pane.
 */
export function RunningTasksControl({count}: {count: number})
{
	const host = useOptionalPaneHost();
	if (count === 0) return null;
	return (
		<span className="epitaxy-status-control inline-flex items-center">
			<CdsButton
				variant="ghost"
				size="xs"
				onClick={() => host?.openPane("background-tasks")}
				className={`${FLUSH_BOTH} text-inherit hover:text-upstream-accent before:content-[''] before:absolute before:inset-x-0 before:-inset-y-[10px]`}
			>
				{count === 1 ? "1 running task" : `${count} running tasks`}
			</CdsButton>
		</span>
	);
}
