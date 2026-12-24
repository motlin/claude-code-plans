import {useEffect, useRef, useState} from "react";

import {failedTitlesLabel} from "../../lib/failed-titles-label";
import {ErrorGlyph, STATE_ICON_CLASS} from "../status-dot";
import {Tooltip} from "../ui/tooltip";
import {ROW_MARK_TOOLTIP_DELAY_MS} from "../ui/tooltip-classes";

/**
 * Upstream's `c2`: the error mark standing for hidden failed sessions, named by its label and tooltip.
 * Keyboard focus on the heading's toggle around it opens the tooltip at once.
 */
export function FailedTitlesMark({titles}: {titles: readonly (string | null)[]})
{
	const label = failedTitlesLabel(titles);
	const ref = useRef<HTMLSpanElement>(null);
	const [focusVisible, setFocusVisible] = useState(false);

	useEffect(() =>
	{
		const toggle = ref.current?.closest("button");
		if (!toggle) throw new Error("FailedTitlesMark must be inside a heading's toggle button");
		const focus = () =>
		{
			setFocusVisible(toggle.matches(":focus-visible"));
		};
		const blur = () =>
		{
			setFocusVisible(false);
		};
		toggle.addEventListener("focus", focus);
		toggle.addEventListener("blur", blur);
		return () =>
		{
			toggle.removeEventListener("focus", focus);
			toggle.removeEventListener("blur", blur);
		};
	}, []);

	return (
		<span ref={ref} data-names-failed className="flex">
			<Tooltip content={label} delay={ROW_MARK_TOOLTIP_DELAY_MS} forceOpen={focusVisible} triggerIsChild>
				<span role="img" aria-label={label} className={`${STATE_ICON_CLASS} size-6`}>
					<ErrorGlyph />
				</span>
			</Tooltip>
		</span>
	);
}
