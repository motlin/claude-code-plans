import type {ReactNode} from "react";

import {SkeletonGroup} from "../ui/skeleton";
import type {SkeletonHold} from "../ui/skeleton-hold";
import {RAIL_CARD_RING_CLASS} from "./rail-card-ring";

/** One cds Skeleton bar inside a wave group; `index` staggers its breathe 90ms per step. */
export function Bar({className, index, height}: {className: string; index: number; height?: number})
{
	return (
		<div
			data-skeleton=""
			data-cds="Skeleton"
			className={`${className} max-w-full rounded bg-[var(--skeleton-base)]`}
			style={
			{
				...(height === undefined
					? {}
					:
						{
							height: `${height}px`,
						}),
				["--skel-i" as string]: index,
			}}
		/>
	);
}

/**
 * Upstream's rail card SkeletonGroup (`flex flex-col gap-sm py-md px-lg`) at default density:
 * pad-md 8px, pad-lg 12px, gap-sm 8px (comfortable is 12/16/12). The first card's group is the
 * one `role=status` "Loading session details"; the second is decorative.
 */
function CardGroup({hold, label, children}: {hold: SkeletonHold; label?: string; children: ReactNode})
{
	return (
		<SkeletonGroup
			data-skeleton-group=""
			hold={hold}
			status={label !== undefined}
			label={label}
			className="flex flex-col gap-2 py-2 px-3"
		>
			{children}
		</SkeletonGroup>
	);
}

/**
 * Upstream's session rail skeleton (shared-20 `fn`): two cards shown while the rail's cards chunk
 * loads. The first card takes the remembered `--session-rail-first-card-h` (default 8+28+4·32+6 =
 * 170px, comfortable 176) and hides its two rows through `--session-rail-first-card-rows` when that
 * height is too short for them; the second is 2·8+24 = 40px (comfortable 48) under a hairline.
 * `decorative` drops the first card's status, as upstream's route frame draws it.
 */
export function SessionRailSkeleton({hold, decorative = false}: {hold: SkeletonHold; decorative?: boolean})
{
	return (
		<div className="flex w-[var(--session-rail-w,17.5rem)] flex-col gap-2.5 p-px [[data-session-rail-flat]_&]:gap-0 [[data-session-rail-flat]_&]:p-0">
			<div className={`h-[var(--session-rail-first-card-h,170px)] overflow-hidden ${RAIL_CARD_RING_CLASS}`}>
				<CardGroup
					hold={hold}
					{...(decorative
						? {}
						:
							{
								label: "Loading session details",
							})}
				>
					<Bar className="h-[1em] w-20" index={0} height={14} />
					<div className="[display:var(--session-rail-first-card-rows,contents)]">
						<Bar className="h-5 w-full" index={1} />
						<Bar className="h-5 w-full" index={2} />
					</div>
				</CardGroup>
			</div>
			<div
				className={`relative h-10 overflow-hidden ${RAIL_CARD_RING_CLASS} before:absolute before:inset-x-4 before:top-0 before:h-px before:bg-alpha-1`}
			>
				<CardGroup hold={hold}>
					<Bar className="h-[1em] w-20" index={0} height={14} />
				</CardGroup>
			</div>
		</div>
	);
}
