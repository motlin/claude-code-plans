import {useId, useState} from "react";

import type {SessionTaskStop} from "../hooks/use-background-task-stop";
import {useSessionArchive} from "../hooks/use-session-archive";
import {autoArchiveHoldCopy, type AutoArchiveHold} from "../lib/auto-archive-hold";

export interface AutoArchiveHoldLineProps
{
	sessionId: string;
	hold: AutoArchiveHold;
	/** Null when the session has no live pane to stop its tasks in. */
	taskStop: SessionTaskStop | null;
}

/** Upstream `z6` (c1c1ec7b9): what keeps a session that is due for auto-archiving, as a footnote. */
export function AutoArchiveHoldLine({sessionId, hold, taskStop}: AutoArchiveHoldLineProps)
{
	const sentenceId = useId();
	if (hold.reason === "losable_work" && hold.detail === "background_task")
	{
		// Upstream `QSe`.
		return (
			<div
				data-transcript-keeps-pin=""
				data-find-omitted=""
				className="flex min-w-0 max-w-full flex-wrap items-baseline gap-x-1.5 text-footnote"
			>
				<span role="status" aria-live="polite" aria-atomic="true" className="min-w-0 text-secondary">
					<span id={sentenceId}>{autoArchiveHoldCopy(hold)}</span>
				</span>
				{taskStop !== null && (
					<StopTasksAndArchive
						key={sessionId}
						sessionId={sessionId}
						label={hold.count === 1 ? "Stop task and archive" : "Stop tasks and archive"}
						describedBy={sentenceId}
						taskStop={taskStop}
					/>
				)}
			</div>
		);
	}
	return (
		<div
			role="status"
			aria-live="polite"
			data-find-omitted=""
			className="max-w-full text-footnote min-w-0 text-secondary"
		>
			{autoArchiveHoldCopy(hold)}
		</div>
	);
}

function StopTasksAndArchive({
	sessionId,
	label,
	describedBy,
	taskStop,
}: {
	sessionId: string;
	label: string;
	describedBy: string;
	taskStop: SessionTaskStop;
})
{
	const setArchived = useSessionArchive(sessionId);
	const [stopping, setStopping] = useState(false);
	const stopAndArchive = async () =>
	{
		setStopping(true);
		const stopped = await taskStop.stopAll();
		setStopping(false);
		// A failed stop has already toasted.
		if (stopped) setArchived(true);
	};
	return (
		<button
			type="button"
			data-cds="TextLink"
			aria-describedby={describedBy}
			disabled={stopping}
			className={`cds-reset text-link inline ${stopping ? "cursor-default opacity-disabled" : "cursor-pointer"} shrink-0`}
			onClick={() =>
			{
				void stopAndArchive();
			}}
		>
			{label}
		</button>
	);
}
