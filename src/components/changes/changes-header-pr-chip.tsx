import {useRef} from "react";

import {assertNever} from "../../lib/assert-never";
import {prGlyph, type PrStatus} from "../../lib/pr-status";
import type {PullRequestSummary} from "../branch-strip-model";
import {GIT_PR_STATE_ICONS} from "../git-pr-state-icons";
import {GIT_PR_STATE_LABELS} from "../git-pr-state-labels";
import {openablePrUrl} from "../../lib/pr-url";
import {PrLinkContextMenu} from "../pr-link-context-menu";
import {cdsButtonClass} from "../ui/cds-button";
import {Icon} from "../ui/icon";
import {Pulse} from "../ui/pulse";
import {CHIP_ROOM_CLASS, usePrChipRoom} from "./pr-chip-room";

type PrChecks = NonNullable<PrStatus["checks"]>;

type CiStatus = "passed" | "failed" | "pending" | "skipped" | "unavailable";

const CI_LABELS =
{
	failed: "CI: checks failing",
	pending: "CI: checks in progress",
	passed: "CI: all checks passed",
} as const;

function ciStatus(checks: PrChecks): keyof typeof CI_LABELS
{
	if (checks.failed > 0) return "failed";
	if (checks.pending > 0) return "pending";
	return "passed";
}

/** Upstream `vn`: the bare CI mark. The caller names it. */
export function CiGlyph({status}: {status: CiStatus})
{
	switch (status)
	{
		case "passed":
			return <Pulse animate={false} color="var(--color-git-added)" />;
		case "failed":
			// The box keeps the dot's 6px footprint; the X overflows it.
			return (
				<span
					aria-hidden="true"
					className="flex size-[calc(0.375rem*var(--cds-rem-scale,1))] shrink-0 items-center justify-center"
				>
					<Icon name="X" size="xs" className="me-0.5 shrink-0 text-git-removed" />
				</span>
			);
		case "pending":
			return <Pulse animate={false} color="var(--cds-text-secondary)" className="df-tab-dot-running" />;
		case "skipped":
		case "unavailable":
			return <Pulse hollow animate={false} color="var(--upstream-alpha-5)" className="forced-colors:border" />;
		default:
			return assertNever(status);
	}
}

/** Upstream `Zp`'s plain CI glyph: none for a merged or closed PR. */
function ChipCi({status}: {status: PrStatus | undefined})
{
	if (status?.checks === undefined || status.state === "merged" || status.state === "closed") return null;
	const ci = ciStatus(status.checks);
	return (
		<span
			role="img"
			aria-label={CI_LABELS[ci]}
			className="-me-2 inline-flex size-6 shrink-0 items-center justify-center"
		>
			<CiGlyph status={ci} />
		</span>
	);
}

function ChipParts({pr, url, afterBadge}: {pr: PullRequestSummary; url: string; afterBadge: boolean})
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
				<ChipCi status={status} />
			</span>
		</span>
	);
}

/**
 * Upstream `jC` → `FC` → `IC`: the Changes header's PR chip, a ghost link to the PR with its state glyph, `#N` while
 * there is room, and the CI glyph. Locally a click always opens the PR on its forge: there is no PR pane.
 * Keyed by session and PR, so a new PR starts from fresh fit state.
 */
export function ChangesHeaderPrChip({
	sessionId,
	pr,
	afterBadge = false,
}: {
	sessionId: string;
	pr: PullRequestSummary | null;
	/** A list note badge sits before the chip (changes-header-list-note-badges). */
	afterBadge?: boolean;
})
{
	const url = openablePrUrl(pr?.url);
	if (pr === null || url === undefined) return null;
	return <ChipParts key={`${sessionId}:${pr.number}`} pr={pr} url={url} afterBadge={afterBadge} />;
}
