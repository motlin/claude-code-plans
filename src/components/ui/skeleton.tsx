import {type AnimationEvent, type CSSProperties, type ReactNode, useEffect, useEffectEvent, useState} from "react";

import type {SkeletonHold} from "./skeleton-hold";

/**
 * Upstream's cds Skeleton: a tinted block with a shimmer sweep and an sr-only
 * "Loading" status. Callers pass the shape (`h-[1em] rounded w-28`, `size-9 rounded-card`).
 */
export function Skeleton({
	className,
	style,
	decorative = false,
	silent = false,
	as: Tag = "div",
}: {
	className: string;
	style?: CSSProperties;
	/** Inside a decorative SkeletonGroup (upstream `XL`): a plain bar with no shimmer, role or label. */
	decorative?: boolean;
	/** Upstream's standalone `decorative`: the shimmer stays, but the bar is aria-hidden with no role or label. */
	silent?: boolean;
	/** Upstream's `as: "span"` renders a `block` span, for skeletons inside inline markup. */
	as?: "div" | "span";
})
{
	const block = Tag === "span" ? "block " : "";
	if (decorative)
		return (
			<Tag
				data-cds="Skeleton"
				style={style}
				className={`${block}max-w-full rounded bg-[var(--skeleton-base)] ${className}`}
			/>
		);
	// An overlay passes `absolute`; otherwise the shimmer is positioned against the block itself.
	const position = /(^|\s)absolute(\s|$)/.test(className) ? "" : "relative ";
	return (
		<Tag
			data-cds="Skeleton"
			role={silent ? undefined : "status"}
			aria-hidden={silent ? true : undefined}
			style={style}
			className={`${block}${position}max-w-full overflow-hidden bg-[var(--skeleton-base)] after:absolute after:inset-0 after:animate-[shimmer_2s_linear_infinite] after:bg-[linear-gradient(90deg,transparent,var(--skeleton-sheen),transparent)] motion-reduce:after:hidden ${className}`}
		>
			{silent ? null : <span className="sr-only">Loading</span>}
		</Tag>
	);
}

/** Upstream's `cds-placeholder-reveal`: the fade-in of a held group itself, not an animation of one of its bars. */
function isReveal(event: AnimationEvent<HTMLElement>): boolean
{
	return event.animationName === "placeholder-reveal" && event.target === event.currentTarget;
}

/**
 * Upstream's cds SkeletonGroup. The default is decorative (`$n`): no role or label, its children hidden from
 * assistive tech. `status` is upstream's labelled group: the group itself is the `role=status` region, its sr-only
 * `data-skeleton-label` span stays empty until the group shows, and only its bars are hidden.
 * `hold="delayed"` fades the group in after `--placeholder-reveal-delay` (0.5s) and counts as shown once that fade
 * starts; `{none: reason}` shows it at once. `onShown` runs when the group shows, `onHidden` when a shown group unmounts.
 */
export function SkeletonGroup({
	hold,
	status = false,
	label = "Loading",
	onShown,
	onHidden,
	className,
	children,
	...markers
}: {
	hold: SkeletonHold;
	status?: boolean;
	label?: string | undefined;
	onShown?: () => void;
	onHidden?: () => void;
	className?: string;
	children: ReactNode;
	/** Markers the breathe rules in globals.css match a group by. */
	"data-palette-skeleton"?: "";
	"data-skeleton-group"?: "";
})
{
	const [revealed, setRevealed] = useState(false);
	const [settled, setSettled] = useState(false);
	const shown = hold !== "delayed" || revealed;
	const reportShown = useEffectEvent(() => onShown?.());
	const reportHidden = useEffectEvent(() => onHidden?.());
	useEffect(() =>
	{
		if (!shown) return undefined;
		reportShown();
		return () => reportHidden();
	}, [shown]);
	return (
		<div
			{...markers}
			data-cds="SkeletonGroup"
			data-motion="wave"
			data-hold={hold === "delayed" ? "delayed" : "none"}
			data-hold-reason={hold === "delayed" ? undefined : hold.none}
			data-shown={shown ? "" : undefined}
			data-settled={settled ? "" : undefined}
			role={status ? "status" : undefined}
			aria-hidden={status ? undefined : "true"}
			className={className}
			style={
				settled
					?
						{
							["--cds-skel-settled" as string]: "100000ms",
						}
					: undefined
			}
			onAnimationStart={(event) =>
			{
				if (isReveal(event)) setRevealed(true);
			}}
			onAnimationEnd={(event) =>
			{
				if (isReveal(event)) setSettled(true);
			}}
		>
			{status ? (
				<span className="sr-only" data-skeleton-label="true">
					{shown ? label : ""}
				</span>
			) : null}
			<div aria-hidden="true" className="contents">
				{children}
			</div>
		</div>
	);
}
