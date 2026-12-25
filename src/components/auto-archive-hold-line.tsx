import {autoArchiveHoldCopy, type AutoArchiveHold} from "../lib/auto-archive-hold";

/** Upstream `z6` (c1c1ec7b9): what keeps a session that is due for auto-archiving, as a footnote. */
export function AutoArchiveHoldLine({hold}: {hold: AutoArchiveHold})
{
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
