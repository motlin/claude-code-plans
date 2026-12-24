import type {ReactNode} from "react";

// Its own module: the session page draws the docked question on the cold load, and approval-card.tsx loads later.

/**
 * Upstream's shared approval header row (`hE` around the cds title row `To`): an optional leading slot on the title's
 * baseline, the title, a secondary subtitle under it and trailing controls. The shell draws the tinted band around it.
 */
export function ApprovalCardHeader({
	inFlow,
	leading,
	leadingStacks = false,
	subtitle,
	trailing,
	titleNamesCard = false,
	titleProps,
	children,
}: {
	/** Inline in the transcript, the title is regular weight; docked, it is semibold. */
	inFlow: boolean;
	leading?: ReactNode;
	/** The title wraps under a leading slot that is too wide for it, except on a short viewport. */
	leadingStacks?: boolean;
	subtitle?: ReactNode;
	trailing?: ReactNode;
	/** The title is the card's stop name (`src/lib/stop-name.ts`). */
	titleNamesCard?: boolean;
	/** Data hooks for the title element. */
	titleProps?: Record<`data-${string}`, string>;
	children: ReactNode;
})
{
	return (
		<div className="text-primary min-h-[24px] shrink-0 flex items-center gap-1">
			<div className="flex flex-col gap-0.5 min-w-0 flex-1 text-body">
				<div
					className={`flex items-baseline gap-x-xs gap-y-1${leadingStacks ? " flex-wrap vh-max-420:flex-nowrap" : ""}`}
				>
					{leading && (
						<span className="flex h-lh shrink-0 items-center empty:hidden before:invisible before:content-['\200b']">
							{leading}
						</span>
					)}
					<div
						{...titleProps}
						className={`min-w-0 break-words ${inFlow ? "text-body" : "text-body-semibold"}`}
					>
						<span
							data-card-title=""
							{...(titleNamesCard
								?
									{
										"data-question-stop-name": "",
									}
								: {})}
							className="block"
						>
							{children}
						</span>
					</div>
				</div>
				{subtitle && <div className="text-secondary empty:hidden">{subtitle}</div>}
			</div>
			{trailing && <span className="shrink-0 self-center">{trailing}</span>}
		</div>
	);
}
