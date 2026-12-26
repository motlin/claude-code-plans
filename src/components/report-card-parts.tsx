import {useState} from "react";

import {useTimedFlag} from "../hooks/use-timed-flag";
import {writeClipboardText} from "../lib/clipboard";
import {GhostCopyButton} from "./session-status-card";
import {CdsButton} from "./ui/button";
import {cdsButtonClass} from "./ui/cds-button";
import {Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger} from "./ui/menu";

/** How long the Copy report button shows "Copied" with a check. */
const COPIED_MS = 1200;

/** Upstream's `sm`: a Usage or Stats card's title line, with Copy report once there is something to report. */
export function ReportCardHeader({title, report}: {title: string; report: (() => string) | null})
{
	const [copied, showCopied] = useTimedFlag(COPIED_MS);
	return (
		<span className="flex items-center justify-between text-footnote text-primary pb-xs">
			{title}
			{report !== null && (
				<GhostCopyButton
					size="base"
					copied={copied}
					label="Copy report"
					onCopy={() =>
					{
						void writeClipboardText(report()).then((ok) =>
						{
							if (ok) showCopied();
						});
					}}
				/>
			)}
		</span>
	);
}

/** Upstream's flush ghost toggle under a folded row list: "Show N more", then "Show less". */
export function ShowMoreButton({expanded, hidden, onToggle}: {expanded: boolean; hidden: number; onToggle: () => void})
{
	return (
		<CdsButton variant="ghost" size="sm" aria-expanded={expanded} className="-ms-1.5 self-start" onClick={onToggle}>
			{expanded ? "Show less" : `Show ${hidden} more`}
		</CdsButton>
	);
}

/** Upstream's card picker (`D`, `gg`): a ghost trigger reading the current choice over a radio menu. */
export function CardChoiceMenu<Value extends string>({
	label,
	options,
	value,
	onPick,
	align = "end",
	flush = false,
}: {
	label: string;
	options: readonly (readonly [Value, string])[];
	value: Value;
	/** Undefined while the card loads: the trigger is drawn disabled. */
	onPick: ((value: Value) => void) | undefined;
	align?: "start" | "end";
	/** Pulls the trigger's label out to the card's edge on the `align` side. */
	flush?: boolean;
})
{
	const [open, setOpen] = useState(false);
	const current = options.find(([option]) => option === value)?.[1];
	const outset = align === "start" ? "-ms-1.5" : "-me-1.5";
	return (
		<Menu open={open} onOpenChange={setOpen}>
			<MenuTrigger
				aria-label={label}
				disabled={onPick === undefined}
				className={`${cdsButtonClass("ghost", "sm")}${flush ? ` ${outset}` : ""}`}
			>
				{current}
			</MenuTrigger>
			<MenuContent side="bottom" align={align}>
				<MenuRadioGroup
					value={value}
					onValueChange={(next: Value) =>
					{
						setOpen(false);
						onPick?.(next);
					}}
				>
					{options.map(([option, optionLabel]) => (
						<MenuRadioItem key={option} value={option}>
							{optionLabel}
						</MenuRadioItem>
					))}
				</MenuRadioGroup>
			</MenuContent>
		</Menu>
	);
}
