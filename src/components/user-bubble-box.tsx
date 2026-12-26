import {useCallback, useContext, type ReactNode} from "react";
import {useBubbleBalance} from "../hooks/use-bubble-balance";
import {PromptFlashContext} from "../hooks/use-prompt-flash";
import {useShrinkwrap} from "../hooks/use-shrinkwrap";
import {USER_BUBBLE_CLASS} from "./user-bubble";

/** Upstream's accent flash on a user row, drawn over the bubble's fill and under its text. */
const PROMPT_FLASH_CLASS =
	"epitaxy-reply-flash-accent pointer-events-none absolute inset-0 -z-[1] animate-code-reply-flash-accent motion-reduce:animate-none motion-reduce:bg-upstream-accent-pressed rounded-card";

/**
 * A user bubble whose edge hugs its widest wrapped line, as upstream's UserMessage merges the shrinkwrap ref
 * (`an()`) onto its bubble div. Like upstream it renders `data-balanced` and lets the balance policy drop it from
 * bubbles longer than three lines, before the shrinkwrap fits. It flashes when a prompt jump lands on its row.
 */
export function UserBubbleBox({className = USER_BUBBLE_CLASS, children}: {className?: string; children: ReactNode})
{
	const flashNonce = useContext(PromptFlashContext);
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
		<div ref={ref} className={flashNonce === undefined ? className : `${className} isolate`} data-balanced="">
			{flashNonce !== undefined && <span key={flashNonce} aria-hidden="true" className={PROMPT_FLASH_CLASS} />}
			{children}
		</div>
	);
}
