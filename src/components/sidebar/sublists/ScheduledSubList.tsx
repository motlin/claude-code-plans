import {Link} from "@tanstack/react-router";
import {type ReactNode, useMemo, useState} from "react";

import type {Routine} from "../../../lib/api/routines";
import type {SessionListItem} from "../../../lib/api/sessions";
import {formatNextRun, routineTitle, sortRoutines} from "../../../lib/routines";
import {sessionStateKindLabels} from "../../../lib/schema-choices";
import {sectionHoverWithinProps} from "../../../lib/section-hover-within";
import {GROUP_PAGE_SIZE, ROUTINES_GROUP_KEY, truncateRows} from "../../../lib/session-groups";
import {sessionRowIconKind} from "../../../lib/session-state";
import {toggleSidebarGroup} from "../../../lib/sidebar-store";
import {hasUnseenWork} from "../../../lib/unread-store";
import {SidebarRowDecoration} from "../../session-unread-control";
import {useSettings} from "../../settings-context";
import {SessionStateIcon} from "../../status-dot";
import {useUnseenWorkVersion} from "../../use-has-unseen-work";
import {useRowIconKind} from "../../use-row-icon-kind";
import {FailedTitlesMark} from "../failed-titles-mark";
import {ScheduledHeaderContextMenu} from "../group-header-context-menu";
import
{
	CollapsedBadge,
	FadeLabel,
	OverflowRow,
	ROW_MAIN_CLASS,
	ROW_SHELL_CLASS,
	ROWS_CLASS,
	SECTION_LABEL_CLASS,
	SectionToggle,
} from "../session-group-section";
import {useOverflowAnnouncement} from "../use-overflow-announcement";
import {ROVING_ITEM_PROPS} from "../use-roving-focus";

const LABEL = "Scheduled";

/**
 * Upstream's built-in "routines" section, between Pinned and the manual sections: the routines that can
 * still fire, soonest first. Collapsed, it lists only those of the open session. There is no New task
 * button, since routines are only created from inside a session here.
 */
export function ScheduledSubList({
	routines,
	now,
	sessions,
	expanded,
	sectionKeys,
	activeItemId,
}: {
	/** The active routines, at least one. */
	routines: readonly Routine[];
	/** When the routines were fetched, which their next runs are worded from. */
	now: number;
	/** The loaded sessions, whose state marks the routines they own. */
	sessions: ReadonlyMap<string, SessionListItem>;
	expanded: boolean;
	/** Every section shown in the list, for the header menu's Collapse all and Expand all. */
	sectionKeys: readonly string[];
	activeItemId: string | null;
})
{
	const [extraRevealed, setExtraRevealed] = useState(0);
	const [announcement, announce] = useOverflowAnnouncement();
	const sorted = useMemo(() => sortRoutines(routines, "next-run"), [routines]);
	const {shown, hidden, revealCount, canShowLess} = truncateRows(sorted, GROUP_PAGE_SIZE, extraRevealed);
	const rows = expanded ? shown : sorted.filter((routine) => routine.sessionId === activeItemId);
	useUnseenWorkVersion();
	const unreadIds = [...new Set(routines.map((routine) => routine.sessionId))].filter(
		(sessionId) => hasUnseenWork(sessionId) && sessionId !== activeItemId,
	);
	const overflowKey = `label:showmore:${ROUTINES_GROUP_KEY}`;
	return (
		<div
			data-testid="sidebar-scheduled"
			data-tab-section=""
			data-group-key={ROUTINES_GROUP_KEY}
			{...sectionHoverWithinProps}
			className="group/section flex flex-col gap-px"
		>
			<div
				data-sidebar-group-label
				data-rowless={expanded || rows.length > 0 ? undefined : ""}
				className={SECTION_LABEL_CLASS}
			>
				<ScheduledHeaderContextMenu unreadIds={unreadIds} sectionKeys={sectionKeys}>
					<SectionToggle
						label={LABEL}
						expanded={expanded}
						onToggle={() =>
						{
							toggleSidebarGroup(ROUTINES_GROUP_KEY);
						}}
						badge={
							expanded ? undefined : (
								<ClosedMark routines={sorted} sessions={sessions} activeItemId={activeItemId} />
							)
						}
					/>
				</ScheduledHeaderContextMenu>
			</div>
			<div data-group-rows className={`${ROWS_CLASS} pb-[var(--sb-group-pb)]`}>
				{rows.map((routine) => (
					<RoutineRow
						key={routine.toolUseId}
						routine={routine}
						now={now}
						session={sessions.get(routine.sessionId)}
						selected={routine.sessionId === activeItemId}
					/>
				))}
				{expanded && hidden.length > 0 && (
					<OverflowRow
						rowKey={overflowKey}
						ariaLabel={`Show ${revealCount} more in ${LABEL}`}
						onClick={() =>
						{
							announce(`Showing ${revealCount} more in ${LABEL}`);
							setExtraRevealed(extraRevealed + GROUP_PAGE_SIZE);
						}}
					>
						Show more
					</OverflowRow>
				)}
				{expanded && canShowLess && (
					<OverflowRow
						rowKey={overflowKey}
						ariaLabel={`Show less in ${LABEL}`}
						onClick={() =>
						{
							announce(`Showing less in ${LABEL}`);
							setExtraRevealed(0);
						}}
					>
						Show less
					</OverflowRow>
				)}
				{announcement}
			</div>
		</div>
	);
}

/**
 * What the collapsed section's routines need, by their owning sessions' state (upstream `dH`): one awaiting
 * input, else the failed ones by title however old, else unread work. The open session is never unread.
 */
function ClosedMark({
	routines,
	sessions,
	activeItemId,
}: {
	routines: readonly Routine[];
	sessions: ReadonlyMap<string, SessionListItem>;
	activeItemId: string | null;
})
{
	const {settings} = useSettings();
	const kinds = routines.map((routine) =>
	{
		const session = sessions.get(routine.sessionId);
		if (session === undefined) return "idle";
		return sessionRowIconKind(
			{
				bucket: session.bucket,
				unseen: hasUnseenWork(session.id) && session.id !== activeItemId,
				serverUnseen: session.unseen,
				unseenError: session.unseenError === true,
				prStatus: session.prStatus,
				showPrStatus: settings.sessionListPrefs.showPrStatus,
			},
		);
	});
	const failedTitles = routines.filter((_, index) => kinds[index] === "error").map(routineTitle);
	let mark: ReactNode;
	if (kinds.includes("awaiting"))
	{
		mark = <SessionStateIcon kind="awaiting" label="A session in this group is waiting on you" live={false} />;
	}
	else if (failedTitles.length > 0) mark = <FailedTitlesMark titles={failedTitles} />;
	else if (kinds.includes("ready")) mark = <SessionStateIcon kind="ready" label="Unread" live={false} />;
	else return null;
	return <CollapsedBadge>{mark}</CollapsedBadge>;
}

/** When the routine runs, in words: its schedule, else its next run. */
function scheduleLabel(routine: Routine, now: number): string | null
{
	if (routine.humanSchedule !== null) return routine.humanSchedule;
	return routine.nextRunAt === null ? routine.schedule : formatNextRun(routine.nextRunAt, now);
}

function RoutineRow({
	routine,
	now,
	session,
	selected,
}: {
	routine: Routine;
	now: number;
	/** The session that scheduled it, undefined while the list hasn't loaded it. */
	session: SessionListItem | undefined;
	selected: boolean;
})
{
	const schedule = scheduleLabel(routine, now);
	const target =
		routine.recordUuid === null
			? (
				{
					to: "/session/$id",
					params:
					{
						id: routine.sessionId,
					},
				} as const)
			: (
				{
					to: "/session/$id/source/$uuid",
					params:
					{
						id: routine.sessionId,
						uuid: routine.recordUuid,
					},
				} as const);
	return (
		<div
			data-row=""
			data-row-key={`routine:${routine.toolUseId}`}
			className={`group group/session-row relative ${ROW_SHELL_CLASS}`}
		>
			<Link
				{...target}
				{...ROVING_ITEM_PROPS}
				data-row-main-button
				data-selected={selected ? "focused" : undefined}
				className={ROW_MAIN_CLASS}
			>
				<span data-row-label className="min-w-0 flex-1 ps-2">
					<FadeLabel text={routineTitle(routine)}>
						{session !== undefined && <RoutineStatusText session={session} selected={selected} />}
					</FadeLabel>
				</span>
				<span className="max-w-1/2 shrink-0 text-xs text-muted-as-secondary me-[calc(var(--sb-row-ctl-inset)+var(--sb-row-ctl)-var(--sb-row-px))]">
					{schedule !== null && (
						<span
							data-routine-schedule=""
							className="pointer-events-none flex items-center gap-1.5 group-hover:opacity-0 group-has-[:focus-visible]:opacity-0 group-data-[menu-open=true]:opacity-0"
						>
							<span className="min-w-0 truncate">{schedule}</span>
						</span>
					)}
				</span>
			</Link>
			{session !== undefined && (
				<SidebarRowDecoration session={session} envGlyph={false} paneSelected={selected} />
			)}
		</div>
	);
}

/** The owning session's state for screen readers; its own row announces the changes. */
function RoutineStatusText({session, selected}: {session: SessionListItem; selected: boolean})
{
	const {kind} = useRowIconKind(session, selected);
	return kind === "idle" ? null : <span className="sr-only"> {sessionStateKindLabels[kind]}</span>;
}
