/**
 * Upstream's titlebar pill compaction (claude.ai/code chunks cd54a5401 and
 * c73f45bc3), ported as pure maths. Since build bcb2865eb1 nothing in the trail
 * folds: once the title truncates with no free space the origin pills compact
 * to icons, and they re-expand only with room to spare.
 */

/** Free space the pills need before they re-expand (`Mt`). */
const PILL_REEXPAND_FREE_PX = 96;
/** Hysteresis tolerance (`Nt`). */
const TOLERANCE_PX = 1;
/** Free space at or under which the pills compact (`Pt`). */
const PILL_COMPACT_FREE_PX = 0.5;
/** Extra budget a refused re-expand demands next time (`It`). */
const REEXPAND_REFUSED_PX = 4;
/** Measure passes allowed per burst before giving up (`Ft`). */
export const MAX_PASSES = 8;

/** `qt`: compact with no free space and a truncated title; re-expand only with room to spare. */
export function pillsCompact(
	previous: boolean,
	{
		freePx,
		titleClientPx,
		titleNaturalPx,
		pillBudget,
		pillBudgetAtCollapse,
	}:
	{
		freePx: number;
		titleClientPx: number;
		titleNaturalPx: number;
		pillBudget: number;
		pillBudgetAtCollapse: number;
	},
): boolean
{
	if (previous) return !(pillBudget > pillBudgetAtCollapse + TOLERANCE_PX && freePx >= PILL_REEXPAND_FREE_PX);
	return freePx <= PILL_COMPACT_FREE_PX && titleClientPx < titleNaturalPx;
}

/** One measurement of the titlebar row. */
export interface PillGeometry
{
	/** The gaps between the row's children. */
	freePx: number;
	/** The widths of the row's children other than the title's cluster. */
	otherPx: number;
	titleClientPx: number;
	/** The title's `scrollWidth`. */
	titleNaturalPx: number;
	/** The row's `clientWidth`. */
	rootPx: number;
}

export interface PillState
{
	compact: boolean;
	pillBudgetAtCollapse: number;
	/** The pills compacted during this measure burst, so they may not re-expand in it. */
	compactedThisBurst: boolean;
}

/** One pass of upstream's measure (`dn`): pill compaction with hysteresis. */
export function pillPass(geometry: PillGeometry, state: PillState): PillState
{
	const pillBudget = geometry.rootPx - geometry.otherPx - geometry.titleNaturalPx;
	let compact = pillsCompact(
		state.compact,
		{
			freePx: geometry.freePx,
			titleClientPx: geometry.titleClientPx,
			titleNaturalPx: geometry.titleNaturalPx,
			pillBudget,
			pillBudgetAtCollapse: state.pillBudgetAtCollapse,
		},
	);
	let {pillBudgetAtCollapse, compactedThisBurst} = state;
	if (state.compact && !compact && compactedThisBurst)
	{
		compact = true;
		pillBudgetAtCollapse = pillBudget + REEXPAND_REFUSED_PX;
	}
	else if (compact && !state.compact)
	{
		pillBudgetAtCollapse = pillBudget;
		compactedThisBurst = true;
	}
	else if (!compact && state.compact)
	{
		pillBudgetAtCollapse = -Infinity;
	}
	return {
		compact,
		pillBudgetAtCollapse,
		compactedThisBurst,
	};
}
