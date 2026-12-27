import {useRef} from "react";

import {PR_CI_LABELS, prCiSummary} from "../../lib/pr-ci-status";
import {type GhStatus, prGlyph, type PrStatusWithCheckRuns} from "../../lib/pr-status";
import type {PullRequestSummary} from "../branch-strip-model";
import {GIT_PR_STATE_ICONS} from "../git-pr-state-icons";
import {GIT_PR_STATE_LABELS} from "../git-pr-state-labels";
import {openablePrUrl, prChecksUrl} from "../../lib/pr-url";
import {PrLinkContextMenu} from "../pr-link-context-menu";
import {cdsButtonClass} from "../ui/cds-button";
import {Icon} from "../ui/icon";
import {CiGlyph} from "./ci-glyph";
import {PrChecksPopover} from "./pr-checks-popover";
import {CHIP_ROOM_CLASS, usePrChipRoom} from "./pr-chip-room";

/**
 * Upstream `Zp`: the checks button of an open or draft PR, or a bare CI mark when the forge's PR pages aren't
 * GitHub's. A merged or closed PR shows neither.
 */
function ChipCi({
	sessionId,
	status,
	url,
	ghStatus,
}: {
	sessionId: string;
	status: PrStatusWithCheckRuns | undefined;
	url: string;
	ghStatus: GhStatus | undefined;
})
{
	if (status === undefined || status.state === "merged" || status.state === "closed") return null;
	const checksUrl = prChecksUrl(url);
	if (checksUrl !== undefined)
		return <PrChecksPopover sessionId={sessionId} pr={status} checksUrl={checksUrl} ghStatus={ghStatus} />;
	if (status.checks === undefined) return null;
	const ci = prCiSummary(status).status;
	return (
		<span
			role="img"
			aria-label={PR_CI_LABELS[ci]}
			className="-me-2 inline-flex size-6 shrink-0 items-center justify-center"
		>
			<CiGlyph status={ci} />
		</span>
	);
}

function ChipParts({
	sessionId,
	pr,
	url,
	ghStatus,
	afterBadge,
}: {
	sessionId: string;
	pr: PullRequestSummary;
	url: string;
	ghStatus: GhStatus | undefined;
	afterBadge: boolean;
})
{
	const chipRef = useRef<HTMLSpanElement>(null);
	const partsRef = useRef<HTMLSpanElement>(null);
	const room = usePrChipRoom(
		{
			chipRef,
			partsRef,
			afterBadge,
		},
	);
	const status = pr.status;
	const state = status === undefined ? undefined : prGlyph(status).state;
	const label = state === undefined ? `#${pr.number}` : `#${pr.number} · ${GIT_PR_STATE_LABELS[state]}`;
	const iconOnly = room !== "number";
	return (
		<span
			ref={chipRef}
			data-chip-room={room}
			className={room === "none" ? `${CHIP_ROOM_CLASS} w-0` : CHIP_ROOM_CLASS}
		>
			<span className="h-full" />
			<span ref={partsRef} className={`${afterBadge ? "ps-3" : "ps-1"} flex h-full shrink-0 items-center`}>
				<PrLinkContextMenu prUrl={url} linkTooltip={label}>
					{/* Upstream's header is a roving toolbar, so its links sit out of the tab order. */}
					<a
						href={url}
						target="_blank"
						rel="noopener"
						tabIndex={-1}
						aria-label={label}
						className={`${cdsButtonClass("ghost")}${iconOnly ? " size-control px-0" : ""}`}
					>
						<span className="inline-flex min-w-0 items-center gap-1">
							<span className="-ms-1 inline-flex">
								<Icon
									name={state === undefined ? "GitPullRequest" : GIT_PR_STATE_ICONS[state].icon}
									customSize={14}
									bold
									style={
									{
										color: state === undefined ? undefined : GIT_PR_STATE_ICONS[state].color,
									}}
								/>
							</span>
							{!iconOnly && <bdi className="text-footnote text-muted-as-secondary">#{pr.number}</bdi>}
						</span>
					</a>
				</PrLinkContextMenu>
				<ChipCi sessionId={sessionId} status={status} url={url} ghStatus={ghStatus} />
			</span>
		</span>
	);
}

/**
 * Upstream `jC` → `FC` → `IC`: the Changes header's PR chip, a ghost link to the PR with its state glyph, `#N` while
 * there is room, and the CI checks button. Locally a click always opens the PR on its forge: there is no PR pane.
 * Keyed by session and PR, so a new PR starts from fresh fit state.
 */
export function ChangesHeaderPrChip({
	sessionId,
	pr,
	ghStatus,
	afterBadge = false,
}: {
	sessionId: string;
	pr: PullRequestSummary | null;
	/** Whether the server's `gh` works; undefined before it has shown that. */
	ghStatus: GhStatus | undefined;
	/** A list note badge sits before the chip (changes-header-list-note-badges). */
	afterBadge?: boolean;
})
{
	const url = openablePrUrl(pr?.url);
	if (pr === null || url === undefined) return null;
	return (
		<ChipParts
			key={`${sessionId}:${pr.number}`}
			sessionId={sessionId}
			pr={pr}
			url={url}
			ghStatus={ghStatus}
			afterBadge={afterBadge}
		/>
	);
}
