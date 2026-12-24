import {failedTitlesLabel} from "../../lib/failed-titles-label";
import {ErrorGlyph, STATE_ICON_CLASS} from "../status-dot";
import {Tooltip} from "../ui/tooltip";
import {ROW_MARK_TOOLTIP_DELAY_MS} from "../ui/tooltip-classes";

/** Upstream's `c2`: the error mark standing for hidden failed sessions, named by its label and tooltip. */
export function FailedTitlesMark({titles}: {titles: readonly (string | null)[]})
{
	const label = failedTitlesLabel(titles);
	return (
		<span data-names-failed className="flex">
			<Tooltip content={label} delay={ROW_MARK_TOOLTIP_DELAY_MS} triggerIsChild>
				<span role="img" aria-label={label} className={`${STATE_ICON_CLASS} size-6`}>
					<ErrorGlyph />
				</span>
			</Tooltip>
		</span>
	);
}
