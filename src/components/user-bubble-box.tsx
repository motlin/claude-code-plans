import {useCallback, type ReactNode} from "react";
import {useBubbleBalance} from "../hooks/use-bubble-balance";
import {useShrinkwrap} from "../hooks/use-shrinkwrap";
import {USER_BUBBLE_CLASS} from "./user-bubble";

/**
 * A user bubble whose edge hugs its widest wrapped line, as upstream's UserMessage merges the shrinkwrap ref
 * (`an()`) onto its bubble div. Like upstream it renders `data-balanced` and lets the balance policy drop it from
 * bubbles longer than three lines, before the shrinkwrap fits.
 */
export function UserBubbleBox({className = USER_BUBBLE_CLASS, children}: {className?: string; children: ReactNode})
{
	const balance = useBubbleBalance();
	const shrinkwrap = useShrinkwrap();
	const ref = useCallback(
		(el: HTMLElement | null) =>
		{
			balance(el);
			shrinkwrap(el);
		},
		[balance, shrinkwrap],
	);
	return (
		<div ref={ref} className={className} data-balanced="">
			{children}
		</div>
	);
}
