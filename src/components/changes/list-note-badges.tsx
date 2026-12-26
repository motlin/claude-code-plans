import {type ReactNode, useState} from "react";
import {Icon} from "../ui/icon";
import {InfoTipText} from "../ui/info-tip";

/** Why a large diff's list reads differently: its files start collapsed, none can be marked as viewed, or both. */
export type LargeDiffNote = "collapsed" | "collapsed-no-marks" | "no-marks";

/** Upstream `ur`. */
export function LargeDiffNoteText({note}: {note: LargeDiffNote})
{
	return (
		<>
			{note !== "no-marks" && <span>Files are collapsed for large diffs. Select a file to expand it.</span>}
			{note === "collapsed-no-marks" && " "}
			{note !== "collapsed" && <span>Files in a diff this large can’t be marked as viewed.</span>}
		</>
	);
}

/** Upstream's neutral cds Badge pill, which truncates its text. */
const BADGE_CLASS =
	"inline-flex h-control-nested min-w-0 max-w-full items-center gap-1 whitespace-nowrap rounded-[calc(var(--cds-h-control-nested)/2)] border border-solid border-transparent px-[calc(var(--cds-pad-sm)-1px)] font-sans text-caption leading-[15px] font-medium font-badge bg-neutral text-secondary";

/** Upstream `yp`: a badge that opens its note; phones show an info icon in place of the text. */
function NoteBadge({
	tip,
	className = "",
	open,
	onOpenChange,
	children,
}: {
	tip: ReactNode;
	className?: string;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	children: string;
})
{
	return (
		<InfoTipText
			side="bottom"
			popupClassName="max-w-[320px]"
			content={tip}
			open={open}
			onOpenChange={onOpenChange}
			className={`min-w-10 max-sm:min-w-0 max-sm:shrink-0 ${className}`.trimEnd()}
		>
			<span data-cds="Badge" data-cds-badge-shape="pill" className={BADGE_CLASS}>
				<span className="min-w-0 overflow-x-clip text-ellipsis whitespace-nowrap">
					<span className="sm:hidden">
						<Icon name="Info" size="xs" />
					</span>
					<span className="max-sm:sr-only">{children}</span>
				</span>
			</span>
		</InfoTipText>
	);
}

/** Upstream `Cp`: the Changes header's notes about the file list, between the scope label and the PR chip. */
export function ListNoteBadges({partial, large}: {partial: boolean; large: LargeDiffNote | null})
{
	// One tip at a time: opening a badge's tip closes the other's (upstream `bp`).
	const [openTip, setOpenTip] = useState<"partial" | "large" | null>(null);
	const tipState = (tip: "partial" | "large") => (
	{
		open: openTip === tip,
		onOpenChange: (open: boolean) =>
		{
			// A late close of one tip leaves the other open.
			setOpenTip((current) => (open ? tip : current === tip ? null : current));
		},
	});
	return (
		<span className="flex min-w-0 items-center gap-1 max-sm:shrink-0">
			{partial && (
				<NoteBadge
					{...tipState("partial")}
					tip="Only Claude’s edits are shown, not changes from commands Claude ran."
				>
					Claude’s edits only
				</NoteBadge>
			)}
			{large !== null && (
				<NoteBadge
					{...tipState("large")}
					className="shrink-[99999]"
					tip={
						<span className="flex flex-col gap-1">
							<LargeDiffNoteText note={large} />
						</span>
					}
				>
					Large diff
				</NoteBadge>
			)}
		</span>
	);
}
