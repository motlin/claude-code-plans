/** The run of segments `[from, to)` drawn as one "…"; an empty run cuts nothing and leaves the file name to shrink. */
export interface BreadcrumbCut
{
	from: number;
	to: number;
}

const sum = (widths: readonly number[]) => widths.reduce((total, width) => total + width, 0);

/**
 * Upstream's middle cut (shared-945 `mi`), or null when the whole path fits. The file always stays; the first segment
 * stays if it fits, then as many as fit from the end backwards, then from the front.
 */
export function cutBreadcrumb(
	widths: readonly number[],
	ellipsisWidth: number,
	availableWidth: number,
): BreadcrumbCut | null
{
	if (sum(widths) <= availableWidth + 0.5) return null;
	const last = widths.length - 1;
	let budget = availableWidth - 1 - ellipsisWidth - sum(widths.slice(last));
	let from = 0;
	let to = last;
	const keep = (index: number) =>
	{
		const width = widths[index];
		// A run of one is never worth shortening further.
		if (width === undefined || to - from < 2 || width > budget) return false;
		budget -= width;
		return true;
	};
	if (keep(0)) from = 1;
	while (keep(to - 1)) to -= 1;
	while (from > 0 && keep(from)) from += 1;
	return sum(widths.slice(from, to)) > ellipsisWidth
		?
			{
				from,
				to,
			}
		:
			{
				from: 0,
				to: 0,
			};
}
