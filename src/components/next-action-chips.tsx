/*
 * Upstream's "Suggested next actions" chip row (ccc416cfd `Fe`): the chips that fit on one line, and the rest in a
 * "+N" menu that opens upward. An invisible, inert copy of the whole row is what gets measured.
 */
import {type MouseEvent, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState} from "react";
import {flushSync} from "react-dom";

import {chipLabel, type ChipNames, type FlintChip} from "../lib/flint-rules";
import {CdsButton} from "./ui/button";
import {cdsButtonClass} from "./ui/cds-button";
import {Menu, MenuContent, MenuItem, MenuTrigger} from "./ui/menu";

const FIT_TOLERANCE = 0.01;

/** Upstream's `c052f2a6a` `u` and `d`: how many chips fit, leaving room for "+N" when any don't. A lone chip always shows. */
function fittingCount({
	available,
	widths,
	gap,
	moreWidth,
}: {
	available: number;
	widths: readonly number[];
	gap: number;
	moreWidth: number;
}): number
{
	for (let count = widths.length; count > 0; count--)
	{
		const chips = widths.slice(0, count).reduce((sum, width) => sum + width, 0) + gap * (count - 1);
		const more = count < widths.length ? gap + moreWidth : 0;
		if (chips + more <= available + FIT_TOLERANCE) return count;
	}
	return widths.length === 1 ? 1 : 0;
}

/** Upstream's `pe`: the fitting chip count, or null before the row named by `identity` was first measured. */
function useFittingCount(
	boxRef: RefObject<HTMLElement | null>,
	sizerRef: RefObject<HTMLElement | null>,
	identity: string,
): number | null
{
	const [fit, setFit] = useState<
	{
		identity: string;
		count: number;
	} | null>(null);
	useLayoutEffect(() =>
	{
		const box = boxRef.current;
		const sizer = sizerRef.current;
		if (box === null || sizer === null) return undefined;
		const measure = () =>
		{
			const [moreWidth = 0, ...widths] = Array.from(
				sizer.children,
				(child) => child.getBoundingClientRect().width,
			);
			const count = fittingCount(
				{
					available: box.getBoundingClientRect().width,
					widths,
					gap: Number.parseFloat(getComputedStyle(sizer).columnGap) || 0,
					moreWidth,
				},
			);
			setFit((previous) =>
				previous?.identity === identity && previous.count === count
					? previous
					:
						{
							identity,
							count,
						},
			);
		};
		measure();
		if (typeof ResizeObserver === "undefined") return undefined;
		const observer = new ResizeObserver(() =>
		{
			flushSync(measure);
		});
		observer.observe(box);
		observer.observe(sizer);
		return () =>
		{
			observer.disconnect();
		};
	}, [boxRef, sizerRef, identity]);
	return fit?.identity === identity ? fit.count : null;
}

/** Upstream's `Ve`: a longer connector name truncates instead of pushing other chips into "+N". */
const LONG_LABEL = 16;

/** Upstream's chip width classes. The measuring copy keeps every chip at its narrowest allowed width. */
function chipWidthClass({ruleId}: FlintChip, label: string, measuring: boolean): string
{
	const long = ruleId === "reconnect_connector" && label.length > LONG_LABEL;
	if (measuring) return long ? "w-24 shrink-0" : "shrink-0";
	return long ? "min-w-24 max-w-max shrink-0 grow basis-24" : "min-w-0 !shrink";
}

type PressChip = (chip: FlintChip, event: MouseEvent) => void;

/**
 * One chip. Always secondary: upstream's primary look, ⌘↩ hint and ⌘↩ press belong to a wrap-up's own suggestion, which
 * local sessions never have.
 */
function Chip({chip, label, onPress}: {chip: FlintChip; label: string; onPress?: PressChip})
{
	return (
		<CdsButton
			variant="secondary"
			className={chipWidthClass(chip, label, onPress === undefined)}
			{...(onPress === undefined
				?
					{
						tabIndex: -1,
					}
				:
					{
						onClick: (event: MouseEvent) =>
						{
							onPress(chip, event);
						},
					})}
		>
			<span className="truncate">{label}</span>
		</CdsButton>
	);
}

const MORE_CLASS = `${cdsButtonClass("secondary")} shrink-0 tabular-nums`;

const NO_NAMES: ChipNames = {};

export function NextActionChips({
	chips,
	names = NO_NAMES,
	onShown,
	onPress,
}: {
	chips: readonly FlintChip[];
	names?: ChipNames;
	/** Upstream's `onPainted`: the chips outside the "+N" menu, once they are on screen. */
	onShown: (shown: readonly FlintChip[]) => void;
	onPress: PressChip;
})
{
	const label = ({ruleId}: FlintChip) => chipLabel(ruleId, names);
	const boxRef = useRef<HTMLDivElement>(null);
	const sizerRef = useRef<HTMLDivElement>(null);
	const count = useFittingCount(boxRef, sizerRef, chips.map(label).join("|"));
	const shown = useMemo(() => (count === null ? chips : chips.slice(0, count)), [chips, count]);
	const folded = chips.slice(shown.length);
	useEffect(() =>
	{
		if (count !== null) onShown(shown);
	}, [count, shown, onShown]);
	return (
		<div ref={boxRef} role="group" aria-label="Suggested next actions" className="flex min-w-0 relative w-full">
			<div className="-mx-1.5 flex min-w-0 flex-1 items-center overflow-x-clip px-1.5 flex-nowrap gap-sm">
				{shown.map((chip) => (
					<Chip key={chip.key} chip={chip} label={label(chip)} onPress={onPress} />
				))}
				{folded.length > 0 && (
					<Menu>
						<MenuTrigger className={MORE_CLASS} aria-label={`Show ${folded.length} more`}>
							+{folded.length}
						</MenuTrigger>
						<MenuContent side="top">
							{folded.map((chip) => (
								<MenuItem
									key={chip.key}
									onSelect={(event) =>
									{
										onPress(chip, event);
									}}
								>
									{label(chip)}
								</MenuItem>
							))}
						</MenuContent>
					</Menu>
				)}
			</div>
			<div aria-hidden="true" inert className="pointer-events-none invisible absolute inset-0 overflow-clip">
				<div ref={sizerRef} className="absolute start-0 top-0 flex w-max gap-sm">
					<button type="button" tabIndex={-1} className={MORE_CLASS}>
						+1
					</button>
					{chips.map((chip) => (
						<Chip key={chip.key} chip={chip} label={label(chip)} />
					))}
				</div>
			</div>
		</div>
	);
}
