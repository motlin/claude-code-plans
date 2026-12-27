import {ChevronDown, ChevronUp} from "lucide-react";
import type {MouseEvent} from "react";

/**
 * Upstream's 24px "Needs your input" pill, centered 32px above its positioned parent's top. It fades, and is inert
 * while hidden.
 */
export function NeedsInputButton({
	visible,
	pointsUp = false,
	onClick,
}: {
	visible: boolean;
	/** The request is above what is on screen. */
	pointsUp?: boolean;
	onClick: (event: MouseEvent<HTMLButtonElement>) => void;
})
{
	const Chevron = pointsUp ? ChevronUp : ChevronDown;
	return (
		<button
			type="button"
			aria-label="Needs your input. Scroll to the request"
			aria-hidden={visible ? undefined : true}
			inert={!visible}
			tabIndex={visible ? 0 : -1}
			onClick={onClick}
			className={`absolute -top-8 left-1/2 z-[1] inline-flex h-6 in-data-box-over:hidden -translate-x-1/2 cursor-pointer items-center gap-1.5 rounded bg-surface-3 px-1.5 text-secondary shadow-[inset_0_0_0_1px_var(--color-border),0_1px_2px_rgb(0_0_0/0.05)] transition-opacity duration-150 ${
				visible ? "opacity-100" : "pointer-events-none opacity-0"
			}`}
		>
			<span aria-hidden="true" className="size-[6px] shrink-0 rounded-full bg-fill-accent" />
			<span className="text-footnote">Needs your input</span>
			<Chevron aria-hidden="true" className="size-3" />
		</button>
	);
}
