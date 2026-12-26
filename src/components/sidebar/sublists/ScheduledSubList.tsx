import {Link} from "@tanstack/react-router";
import {type ReactNode, useMemo, useState} from "react";

import type {Routine} from "../../../lib/api/routines";
import type {SessionListItem} from "../../../lib/api/sessions";
import {formatNextRun, routineTitle} from "../../../lib/routines";
import {sessionMenuItemLabels, sessionStateKindLabels} from "../../../lib/schema-choices";
import {sectionHoverWithinProps} from "../../../lib/section-hover-within";
import
{
	buildScheduledSection,
	GROUP_PAGE_SIZE,
	type RevealedRows,
	ROUTINES_GROUP_KEY,
	type SessionGroup,
	type SessionGroupRow,
	type SessionListPrefs,
} from "../../../lib/session-groups";
import {sessionMenuReadState} from "../../../lib/session-menu-items";
import {sessionRowIconKind} from "../../../lib/session-state";
import type {SidebarSection} from "../../../lib/sidebar-sections";
import {toggleSidebarGroup} from "../../../lib/sidebar-store";
import {hasUnseenWork, markSeen, markUnseen} from "../../../lib/unread-store";
import {ROW_KEBAB_CLASS} from "../../session-actions-menu";
import {SidebarRowDecoration} from "../../session-unread-control";
import {useSettings} from "../../settings-context";
import {SessionStateIcon} from "../../status-dot";
import {Icon} from "../../ui/icon";
import {ContextMenu, ContextMenuTrigger, Menu, MenuContent, MenuItem, MenuTrigger} from "../../ui/menu";
import {useUnseenWorkVersion} from "../../use-has-unseen-work";
import {useRowIconKind} from "../../use-row-icon-kind";
import {useSidebarMenuOpenWhile} from "../../use-sidebar-menu-open-while";
import {FailedTitlesMark} from "../failed-titles-mark";
import {ScheduledHeaderContextMenu} from "../group-header-context-menu";
import {SectionViewMenu} from "../section-view-menu";
import
{
	CollapsedBadge,
	FadeLabel,
	HeaderControls,
	OverflowRow,
	ROW_MAIN_CLASS,
	ROW_SHELL_CLASS,
	ROWS_CLASS,
	SECTION_LABEL_CLASS,
	SectionToggle,
} from "../session-group-section";
import {useOverflowAnnouncement} from "../use-overflow-announcement";
import {ROVING_ITEM_PROPS} from "../use-roving-focus";

/** A routine as a list row, keyed by its tool use, with its owning session's state and activity. */
interface ScheduledRow extends SessionGroupRow
{
	routine: Routine;
	/** The session that scheduled it, undefined while the list hasn't loaded it. */
	session: SessionListItem | undefined;
}

function toScheduledRow(routine: Routine, session: SessionListItem | undefined): ScheduledRow
{
	return {
		routine,
		session,
		sessionId: routine.toolUseId,
		title: routineTitle(routine),
		bucket: session?.bucket ?? "done",
		project: null,
		archived: false,
		createdAt: routine.createdAt,
		// Upstream `ac`: a routine's latest run, else its creation. Here its runs are turns of the owning session.
		lastActivityAt: session === undefined ? routine.createdAt : Date.parse(session.mtime),
	};
}

/**
 * Upstream's built-in "routines" section, between Pinned and the manual sections: the routines that can
 * still fire, in the section's own Group and sort. Collapsed, it lists only those of the open session.
 * There is no New task button, since routines are only created from inside a session here.
 */
export function ScheduledSubList({
	section,
	statusFilter,
	routines,
	now,
	sessions,
	collapsedKeys,
	sectionKeys,
	activeItemId,
}: {
	/** The section's stored view. */
	section: SidebarSection;
	/** The session list's Status filter, which the header menu passes on. */
	statusFilter: SessionListPrefs["statusFilter"];
	/** The active routines, at least one. */
	routines: readonly Routine[];
	/** When the routines were fetched, which their next runs are worded from. */
	now: number;
	/** The loaded sessions, whose state marks the routines they own. */
	sessions: ReadonlyMap<string, SessionListItem>;
	/** Every collapsed section's key, this one's and its headings' included. */
	collapsedKeys: ReadonlySet<string>;
	/** Every section shown in the list, for the header menu's Collapse all and Expand all. */
	sectionKeys: readonly string[];
	activeItemId: string | null;
})
{
	const [revealed, setRevealed] = useState<RevealedRows>({});
	const {group, subgroups} = useMemo(
		() =>
			buildScheduledSection(
				routines.map((routine) => toScheduledRow(routine, sessions.get(routine.sessionId))),
				section,
				Date.now(),
				revealed,
			),
		[routines, sessions, section, revealed],
	);
	const expanded = !collapsedKeys.has(ROUTINES_GROUP_KEY);
	const holdsOpenRow = (rows: readonly ScheduledRow[]) => rows.some((row) => row.routine.sessionId === activeItemId);
	useUnseenWorkVersion();
	const unreadIds = [...new Set(routines.map((routine) => routine.sessionId))].filter(
		(sessionId) => hasUnseenWork(sessionId) && sessionId !== activeItemId,
	);
	const listProps =
	{
		now,
		activeItemId,
		onReveal: (key: string, extraRevealed: number) =>
		{
			setRevealed((previous) => (
			{
				...previous,
				[key]: extraRevealed,
			}));
		},
	};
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
				data-rowless={expanded || holdsOpenRow(group.sorted) ? undefined : ""}
				data-no-row={expanded || holdsOpenRow(group.sorted) ? undefined : ""}
				className={SECTION_LABEL_CLASS}
			>
				<ScheduledHeaderContextMenu unreadIds={unreadIds} sectionKeys={sectionKeys}>
					<SectionToggle
						label={group.label}
						expanded={expanded}
						onToggle={() =>
						{
							toggleSidebarGroup(ROUTINES_GROUP_KEY);
						}}
						badge={expanded ? undefined : <ClosedMark rows={group.sorted} activeItemId={activeItemId} />}
					/>
				</ScheduledHeaderContextMenu>
				<HeaderControls filterSlot={<SectionViewMenu section={section} statusFilter={statusFilter} />} />
			</div>
			{subgroups === null || !expanded ? (
				<ScheduledRows group={group} expanded={expanded} {...listProps} />
			) : (
				subgroups.map((subgroup) =>
				{
					const subgroupExpanded = !collapsedKeys.has(subgroup.key);
					return (
						<div
							key={subgroup.key}
							data-group-key={subgroup.key}
							{...sectionHoverWithinProps}
							className="group/section flex flex-col"
						>
							<div
								data-sidebar-group-label
								data-rowless={subgroupExpanded || holdsOpenRow(subgroup.sorted) ? undefined : ""}
								data-no-row={subgroupExpanded || holdsOpenRow(subgroup.sorted) ? undefined : ""}
								className={SECTION_LABEL_CLASS}
							>
								<SectionToggle
									label={subgroup.label}
									expanded={subgroupExpanded}
									onToggle={() =>
									{
										toggleSidebarGroup(subgroup.key);
									}}
									badge={
										subgroupExpanded ? undefined : (
											<ClosedMark rows={subgroup.sorted} activeItemId={activeItemId} />
										)
									}
								/>
							</div>
							<ScheduledRows group={subgroup} expanded={subgroupExpanded} {...listProps} />
						</div>
					);
				})
			)}
		</div>
	);
}

/** One heading's rows and its Show more or Show less; collapsed, only the open session's rows. */
function ScheduledRows({
	group,
	expanded,
	now,
	activeItemId,
	onReveal,
}: {
	group: SessionGroup<ScheduledRow>;
	expanded: boolean;
	now: number;
	activeItemId: string | null;
	/** Sets how many rows past its first page a heading reveals, by its key. */
	onReveal: (key: string, extraRevealed: number) => void;
})
{
	const [announcement, announce] = useOverflowAnnouncement();
	const rows = expanded ? group.rows : group.sorted.filter((row) => row.routine.sessionId === activeItemId);
	const overflowKey = `label:showmore:${group.key}`;
	return (
		<div data-group-rows className={`${ROWS_CLASS} pb-[var(--sb-group-pb)]`}>
			{rows.map((row) => (
				<RoutineRow key={row.sessionId} row={row} now={now} selected={row.routine.sessionId === activeItemId} />
			))}
			{expanded && group.hiddenCount > 0 && (
				<OverflowRow
					rowKey={overflowKey}
					ariaLabel={`Show ${group.revealCount} more in ${group.label}`}
					onClick={() =>
					{
						announce(`Showing ${group.revealCount} more in ${group.label}`);
						onReveal(group.key, group.extraRevealed + GROUP_PAGE_SIZE);
					}}
				>
					Show more
				</OverflowRow>
			)}
			{expanded && group.canShowLess && (
				<OverflowRow
					rowKey={overflowKey}
					ariaLabel={`Show less in ${group.label}`}
					onClick={() =>
					{
						announce(`Showing less in ${group.label}`);
						onReveal(group.key, 0);
					}}
				>
					Show less
				</OverflowRow>
			)}
			{announcement}
		</div>
	);
}

/**
 * What the collapsed section's routines need, by their owning sessions' state (upstream `dH`): one awaiting
 * input, else the failed ones by title however old, else unread work. The open session is never unread.
 */
function ClosedMark({rows, activeItemId}: {rows: readonly ScheduledRow[]; activeItemId: string | null})
{
	const {settings} = useSettings();
	const kinds = rows.map(({session}) =>
	{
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
	const failedTitles = rows.filter((_, index) => kinds[index] === "error").map((row) => row.title);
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

/**
 * What the row's menu toggles, or null for no menu. Of upstream's row menu (read, edit, delete) only the read
 * toggle works here, and only for a loaded session that isn't in progress; the open session is never unread.
 */
function useRowReadState(session: SessionListItem | undefined, selected: boolean): "read" | "unread" | null
{
	useUnseenWorkVersion();
	if (session === undefined) return null;
	const readState = sessionMenuReadState(
		session.bucket,
		hasUnseenWork(session.id) && !selected,
		{
			unseenError: session.unseenError === true,
			archived: session.archived,
		},
	);
	return readState === "read" || readState === "unread" ? readState : null;
}

function RowReadItem({sessionId, unread}: {sessionId: string; unread: boolean})
{
	return (
		<MenuItem
			accelerator="u"
			onSelect={() =>
			{
				if (unread) markSeen(sessionId);
				else
					markUnseen(
						sessionId,
						{
							explicit: true,
						},
					);
			}}
		>
			{sessionMenuItemLabels[unread ? "mark-read" : "mark-unread"]}
		</MenuItem>
	);
}

function RoutineRow({row, now, selected}: {row: ScheduledRow; now: number; selected: boolean})
{
	const {routine, session, title} = row;
	const readState = useRowReadState(session, selected);
	const [menuOpen, setMenuOpen] = useState(false);
	const [contextMenuOpen, setContextMenuOpen] = useState(false);
	// A session that starts working while its row's menu is open takes the menu with it.
	if (readState === null && menuOpen) setMenuOpen(false);
	if (readState === null && contextMenuOpen) setContextMenuOpen(false);
	useSidebarMenuOpenWhile(menuOpen || contextMenuOpen);
	const readItem = readState !== null && (
		<RowReadItem sessionId={routine.sessionId} unread={readState === "unread"} />
	);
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
			data-menu-open={menuOpen ? "true" : undefined}
			data-context-menu-open={contextMenuOpen ? "true" : undefined}
			// The menu button takes the schedule's and the mark's place on hover, so a row without one keeps both.
			className={`${readState === null ? "" : "group group/session-row "}relative ${ROW_SHELL_CLASS}`}
		>
			<ContextMenu disabled={readState === null} open={contextMenuOpen} onOpenChange={setContextMenuOpen}>
				<ContextMenuTrigger>
					<Link
						{...target}
						{...ROVING_ITEM_PROPS}
						data-row-main-button
						data-selected={selected ? "focused" : undefined}
						className={ROW_MAIN_CLASS}
					>
						<span data-row-label className="min-w-0 flex-1 ps-2">
							<FadeLabel text={title}>
								{session !== undefined && <RoutineStatusText session={session} selected={selected} />}
							</FadeLabel>
						</span>
						<span className="max-w-1/2 shrink-0 text-xs text-muted-as-secondary me-[calc(var(--sb-row-ctl-inset)+var(--sb-row-ctl)-var(--sb-row-px))]">
							{schedule !== null && (
								<span
									data-routine-schedule=""
									className={`pointer-events-none flex items-center gap-1.5${readState === null ? "" : " group-hover:opacity-0 group-has-[:focus-visible]:opacity-0 group-data-[menu-open=true]:opacity-0"}`}
								>
									<span className="min-w-0 truncate">{schedule}</span>
								</span>
							)}
						</span>
					</Link>
					{session !== undefined && (
						<SidebarRowDecoration session={session} envGlyph={false} paneSelected={selected} />
					)}
				</ContextMenuTrigger>
				<MenuContent>{readItem}</MenuContent>
			</ContextMenu>
			{readState !== null && (
				<Menu open={menuOpen} onOpenChange={setMenuOpen}>
					<MenuTrigger
						aria-label={`More options for ${title}`}
						data-row-action=""
						tabIndex={-1}
						className={ROW_KEBAB_CLASS}
					>
						<Icon name="DotsHorizontal" size="sm" />
					</MenuTrigger>
					<MenuContent align="end">{readItem}</MenuContent>
				</Menu>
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
