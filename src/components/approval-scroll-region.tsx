import {type FocusEvent, type HTMLAttributes, type Ref, useCallback, useRef} from "react";

import {useOverflows} from "../hooks/use-overflows";

/** Upstream's scroller classes (c2d1aeb56), ahead of the caller's. */
const SCROLL_REGION_CLASS =
	"epitaxy-scroll-clamp scroll-fade-y focus-visible:outline-hidden focus-visible:shadow-focus";

/**
 * Upstream's approval scroller (c2d1aeb56): a scroll clamp with an edge fade that becomes a focusable group named
 * `label` only while its content overflows, so keyboard users can scroll it. Keyboard focus on the region itself
 * scrolls it into view; a pointer focus or focus on a child does not.
 */
export function ApprovalScrollRegion({
	label,
	className,
	onFocus,
	children,
	ref,
	...rest
}:
{
	label: string;
	className: string;
	ref?: Ref<HTMLDivElement> | undefined;
} & Omit<HTMLAttributes<HTMLDivElement>, "className" | "role" | "tabIndex" | "aria-label">)
{
	const inner = useRef<HTMLDivElement | null>(null);
	const overflows = useOverflows(inner, children);
	const merged = useCallback(
		(node: HTMLDivElement | null) =>
		{
			inner.current = node;
			if (typeof ref === "function") ref(node);
			else if (ref !== null && ref !== undefined) ref.current = node;
		},
		[ref],
	);
	return (
		<div
			ref={merged}
			tabIndex={overflows ? 0 : undefined}
			role={overflows ? "group" : undefined}
			aria-label={overflows ? label : undefined}
			data-fixed-code-size=""
			{...rest}
			onFocus={(event: FocusEvent<HTMLDivElement>) =>
			{
				onFocus?.(event);
				if (event.target === event.currentTarget && event.currentTarget.matches(":focus-visible"))
				{
					event.currentTarget.scrollIntoView(
						{
							block: "nearest",
						},
					);
				}
			}}
			className={`${SCROLL_REGION_CLASS} ${className}`}
		>
			{children}
		</div>
	);
}
