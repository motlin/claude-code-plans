import {useQuery} from "@tanstack/react-query";
import {useNavigate} from "@tanstack/react-router";
import {type ReactNode, useState} from "react";

import {type SessionListItem, sessionsByIdsQueryOptions} from "../lib/api/sessions";
import {useRestInk} from "../lib/fizzy-lake";
import {formatNarrowRelativeTime} from "../lib/relative-time";
import {sessionLinkTarget} from "../lib/session-link-href";
import {SessionLinkChip} from "./session-link-chip";
import {TurnStatusFrame} from "./turn-status-frame";
import {TURN_STATUS_CLASS, TURN_STATUS_ROW_LAYOUT} from "./turn-status-row-geometry";
import {CdsButton} from "./ui/button";
import {Icon} from "./ui/icon";
import {Menu, MenuContent, MenuItem, MenuTrigger} from "./ui/menu";

/** Upstream's TurnStatus `fd` as the lineage rows use it: a label, the other session, then trailing facts. */
function LineageRow({testId, children}: {testId: string; children: ReactNode})
{
	return (
		<TurnStatusFrame leading={false}>
			<div data-turn-status="" data-testid={testId} data-find-omitted="" className={TURN_STATUS_CLASS}>
				<div
					data-turn-status-marker=""
					data-cds-row=""
					className={`flex ${TURN_STATUS_ROW_LAYOUT} items-center gap-xs`}
				>
					{children}
				</div>
			</div>
		</TurnStatusFrame>
	);
}

function RowLabel({children}: {children: ReactNode})
{
	return <span className={`shrink-0 text-body ${useRestInk()}`}>{children}</span>;
}

function RowTrailing({children}: {children: ReactNode})
{
	return (
		<span
			className={`inline-flex h-[1lh] min-w-0 shrink-0 items-center overflow-visible text-body ${useRestInk()}`}
		>
			{children}
		</span>
	);
}

function SessionChip({session}: {session: SessionListItem})
{
	return (
		<span className="min-w-0 truncate text-body">
			<SessionLinkChip
				sessionId={session.id}
				title={session.title}
				internalTo={`/session/${session.id}`}
				card={sessionLinkTarget(session)}
			/>
		</span>
	);
}

function CreatedTime({created}: {created: string})
{
	const [now] = useState(() => Date.now());
	return (
		<time data-cds="RelativeTime" dateTime={created}>
			{formatNarrowRelativeTime(Date.parse(created), now)}
		</time>
	);
}

/**
 * Upstream's `forkedFrom` row (c01e7498d `$T`), the first of a forked session's transcript: the parent's chip, when
 * this session was created, and whether the parent is archived. A parent the index doesn't hold goes unnamed.
 */
export function ForkedFromRow({sessionId, parentSessionId}: {sessionId: string; parentSessionId: string})
{
	const {data: rows} = useQuery(sessionsByIdsQueryOptions([parentSessionId, sessionId], "all"));
	const parent = rows?.find((row) => row.id === parentSessionId);
	const created = rows?.find((row) => row.id === sessionId)?.created;
	return (
		<LineageRow testId="forked-from">
			<RowLabel>
				{rows !== undefined && parent === undefined ? "Forked from another session" : "Forked from"}
			</RowLabel>
			{parent !== undefined && <SessionChip session={parent} />}
			{created !== undefined && (
				<RowTrailing>
					<CreatedTime created={created} />
				</RowTrailing>
			)}
			{parent?.archived === true && <RowTrailing>Archived</RowTrailing>}
		</LineageRow>
	);
}

/** Upstream's `forkMarker` row (c1c1ec7b9 `oCe`), where sessions were forked from this one. */
export function ForkMarkerRow({childIds}: {childIds: readonly string[]})
{
	const {data: rows = []} = useQuery(sessionsByIdsQueryOptions(childIds, "all"));
	return (
		<LineageRow testId="fork-marker">
			{childIds.length === 1 ? <OneFork child={rows[0]} /> : <ForksMenu childIds={childIds} rows={rows} />}
		</LineageRow>
	);
}

/** Upstream `cCe`: the child's chip, or just its title once archived. */
function OneFork({child}: {child: SessionListItem | undefined})
{
	return (
		<>
			<RowLabel>Forked here</RowLabel>
			{child?.archived === false && <SessionChip session={child} />}
			{child?.archived === true && (
				<>
					<span title={child.title} className="min-w-0 truncate text-body">
						<bdi>{child.title}</bdi>
					</span>
					<RowTrailing>Archived</RowTrailing>
				</>
			)}
		</>
	);
}

/** Upstream `lCe`: a menu of the children in fork order, whose archived ones can't be opened. */
function ForksMenu({childIds, rows}: {childIds: readonly string[]; rows: readonly SessionListItem[]})
{
	const navigate = useNavigate();
	return (
		<Menu>
			<MenuTrigger render={<CdsButton />}>
				{childIds.length} forks from here
				<Icon name="CaretDown" size="xs" />
			</MenuTrigger>
			<MenuContent maxWidthClass="max-w-[min(24rem,var(--available-width))]">
				{childIds.flatMap((id) =>
				{
					const child = rows.find((row) => row.id === id);
					if (child === undefined) return [];
					return [
						<MenuItem
							key={id}
							icon={<Icon name="ArrowSplitRight" size="auto" />}
							disabled={child.archived}
							hint={child.archived ? "Archived" : undefined}
							trailing={
								child.archived ? undefined : (
									<span className="text-footnote text-muted-as-secondary">
										<CreatedTime created={child.created} />
									</span>
								)
							}
							onSelect={() =>
							{
								void navigate(
									{
										to: "/session/$id",
										params:
										{
											id,
										},
									},
								);
							}}
						>
							<bdi>{child.title}</bdi>
						</MenuItem>,
					];
				})}
			</MenuContent>
		</Menu>
	);
}
