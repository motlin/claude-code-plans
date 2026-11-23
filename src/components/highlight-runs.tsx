import type {TextMatch} from "../lib/search-text";

interface Run
{
	text: string;
	highlighted: boolean;
}

function toRuns(text: string, matches: readonly TextMatch[], merge: boolean): Run[]
{
	const merged: TextMatch[] = [];
	for (const match of matches.toSorted((a, b) => a.start - b.start))
	{
		const last = merged.at(-1);
		const start = merge ? Math.max(0, match.start) : Math.max(0, match.start, last?.end ?? 0);
		const end = Math.min(text.length, match.end);
		if (end <= start) continue;
		if (merge && last !== undefined && start <= last.end) last.end = Math.max(last.end, end);
		else
			merged.push(
				{
					start,
					end,
				},
			);
	}
	const runs: Run[] = [];
	let cursor = 0;
	for (const {start, end} of merged)
	{
		if (start > cursor)
			runs.push(
				{
					text: text.slice(cursor, start),
					highlighted: false,
				},
			);
		runs.push(
			{
				text: text.slice(start, end),
				highlighted: true,
			},
		);
		cursor = end;
	}
	if (cursor < text.length)
		runs.push(
			{
				text: text.slice(cursor),
				highlighted: false,
			},
		);
	return runs;
}

/**
 * Renders search-match offsets as upstream's semibold primary runs. Snippets merge touching ranges like upstream's KR;
 * labels pass merge={false} to keep each hit its own run like upstream's XL, clipping only true overlaps.
 */
export function HighlightRuns({
	text,
	matches,
	merge = true,
}: {
	text: string;
	matches: readonly TextMatch[];
	merge?: boolean;
})
{
	return (
		<>
			{toRuns(text, matches, merge).map((run, i) =>
				run.highlighted ? (
					<span key={i} className="font-semibold text-primary">
						{run.text}
					</span>
				) : (
					<span key={i}>{run.text}</span>
				),
			)}
		</>
	);
}
