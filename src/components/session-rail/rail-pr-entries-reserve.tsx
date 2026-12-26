import type {RailPrEntriesSplit} from "../../lib/session-rail-store";
import {SkeletonGroup} from "../ui/skeleton";
import {Bar} from "./session-rail-skeleton";

/** Upstream's `ci` and `li` (`ca80fca8d`): the title and sub-line bar widths, cycled down the list. */
const TITLE_WIDTHS = ["w-[62%]", "w-[48%]", "w-[56%]"] as const;
const SUB_LINE_WIDTHS = ["w-[34%]", "w-[42%]", "w-[28%]"] as const;

function GlyphBar({index}: {index: number})
{
	return (
		<span className="flex size-5 shrink-0 items-center justify-center">
			<Bar className="w-4" index={index} height={16} />
		</span>
	);
}

/** Upstream's `fi`: a stacked PR row, 46px tall. */
function EntryPlaceholder({position, firstBar}: {position: number; firstBar: number})
{
	return (
		<div data-rail-placeholder="entry" className="flex gap-sm gap-x-2.5 px-2 py-1">
			<GlyphBar index={firstBar} />
			<div className="flex min-w-0 flex-1 flex-col gap-0.5">
				<span className="flex h-5 items-center">
					<Bar className={TITLE_WIDTHS[position % 3] ?? TITLE_WIDTHS[0]} index={firstBar + 1} height={12} />
				</span>
				<span className="flex h-4 items-center">
					<Bar
						className={SUB_LINE_WIDTHS[position % 3] ?? SUB_LINE_WIDTHS[0]}
						index={firstBar + 2}
						height={10}
					/>
				</span>
			</div>
		</div>
	);
}

/** Upstream's `di`: a plain Changes row, whose `min-h-6.5` the rail card's overrides resolve to 32px. */
function RowPlaceholder({position, firstBar}: {position: number; firstBar: number})
{
	return (
		<div data-rail-placeholder="row" className="flex min-h-8 w-full min-w-0 items-center gap-sm gap-x-2.5 px-2">
			<GlyphBar index={firstBar} />
			<Bar className={SUB_LINE_WIDTHS[position % 3] ?? SUB_LINE_WIDTHS[0]} index={firstBar + 1} height={12} />
		</div>
	);
}

/** Upstream's `pi` around `ui`: the remembered body height, filled with decorative placeholder entries, then rows. */
export function RailPrEntriesReserve({
	heightPx,
	entries,
	rows,
}: RailPrEntriesSplit &
{
	heightPx: number;
})
{
	return (
		<div
			data-rail-pr-entries-reserve=""
			className="relative shrink-0 overflow-hidden"
			style={
			{
				height: heightPx,
			}}
		>
			<SkeletonGroup data-skeleton-group="" hold="delayed" className="flex flex-col gap-1">
				{Array.from(
					{
						length: entries,
					},
					(_, position) => (
						<EntryPlaceholder key={`entry:${position}`} position={position} firstBar={position * 3} />
					),
				)}
				{Array.from(
					{
						length: rows,
					},
					(_, position) => (
						<RowPlaceholder
							key={`row:${position}`}
							position={position}
							firstBar={entries * 3 + position * 2}
						/>
					),
				)}
			</SkeletonGroup>
		</div>
	);
}
