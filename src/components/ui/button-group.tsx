import {Children, type ReactNode} from "react";

const BUTTON_GROUP_CLASS = "relative inline-flex w-fit shrink-0 items-stretch gap-xs";

/** Upstream's cds ButtonGroup: a labelled group that wraps each child in its own `div[data-cds-segment].contents`. */
export function ButtonGroup({label, children}: {label: string; children: ReactNode})
{
	return (
		<div data-cds="ButtonGroup" role="group" aria-label={label} className={BUTTON_GROUP_CLASS}>
			{Children.map(children, (child) => (
				<div data-cds-segment="" className="contents">
					{child}
				</div>
			))}
		</div>
	);
}
