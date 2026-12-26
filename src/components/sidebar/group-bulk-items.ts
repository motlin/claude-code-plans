import {useArchiveSessions} from "../../hooks/use-session-archive";
import type {SessionGroup, SessionGroupRow} from "../../lib/session-groups";
import {familyKey, setSidebarGroupsCollapsed, useSidebarState} from "../../lib/sidebar-store";
import {useSidebarSelection} from "./selection-context";

/** Upstream's `RB` disabled reasons for a section header menu's bulk items. */
export const BULK_REASONS =
{
	selectAll: "You need at least 2 sessions here that can be selected.",
	collapseAll: "Everything shown is already collapsed.",
	expandAll: "Everything is already expanded.",
	markAllRead: "Nothing to mark as read right now.",
	archiveAllEmpty: "Nothing to archive right now.",
	archiveAllNone:
		"Every item here is pinned, open in a pane or window, already archived, or can’t be archived from here.",
} as const;

interface HeaderRow extends SessionGroupRow
{
	archived: boolean;
}

export interface SectionFoldActions
{
	allCollapsed: boolean;
	noneCollapsed: boolean;
	collapseAll: () => void;
	expandAll: () => void;
}

export interface GroupBulkActions extends SectionFoldActions
{
	canSelectAll: boolean;
	selectAll: () => void;
	/** The section's unarchived sessions Archive all would archive: not pinned and not open. */
	archivableIds: readonly string[];
	archiveAllReason: string;
	archiveAll: () => void;
}

/** Collapse all and Expand all over every section shown in the list. */
export function useSectionFoldActions(sectionKeys: readonly string[]): SectionFoldActions
{
	const {collapsedGroups} = useSidebarState();
	const collapsed = new Set(collapsedGroups);
	return {
		allCollapsed: sectionKeys.every((key) => collapsed.has(key)),
		noneCollapsed: !sectionKeys.some((key) => collapsed.has(key)),
		collapseAll: () =>
		{
			setSidebarGroupsCollapsed(sectionKeys, true);
		},
		expandAll: () =>
		{
			setSidebarGroupsCollapsed(sectionKeys, false);
		},
	};
}

/**
 * The Select all, Collapse all / Expand all and Archive all (N) items that upstream's `rv` header
 * menus share, so the status, date, pinned and folder headers can't drift apart.
 */
export function useGroupBulkActions(
	group: SessionGroup<HeaderRow>,
	sectionKeys: readonly string[],
	activeItemId: string | null,
	pinned: boolean,
): GroupBulkActions
{
	const selection = useSidebarSelection();
	const {collapsedFamilies} = useSidebarState();
	const foldActions = useSectionFoldActions(sectionKeys);
	const archiveSessions = useArchiveSessions();
	const hiddenFamilies = new Set(collapsedFamilies);
	const visibleIds = group.rows.flatMap((row) => [
		row.sessionId,
		...(hiddenFamilies.has(familyKey(row.sessionId))
			? []
			: (group.nested.get(row.sessionId) ?? []).map((child) => child.sessionId)),
	]);
	const bulkScope = group.bulkScope === undefined ? null : new Set(group.bulkScope);
	const bulkHeads = bulkScope === null ? group.rows : group.sorted.filter((row) => bulkScope.has(row.sessionId));
	const unarchived = bulkHeads
		.flatMap((row) => [row, ...(group.allNested.get(row.sessionId) ?? [])])
		.filter((row) => !row.archived);
	const archivableIds = pinned
		? []
		: unarchived.filter((row) => row.sessionId !== activeItemId).map((row) => row.sessionId);
	return {
		...foldActions,
		canSelectAll: selection !== null && visibleIds.length >= 2,
		selectAll: () =>
		{
			selection?.selectOnly(visibleIds);
		},
		archivableIds,
		archiveAllReason: unarchived.length === 0 ? BULK_REASONS.archiveAllEmpty : BULK_REASONS.archiveAllNone,
		archiveAll: () =>
		{
			void archiveSessions(archivableIds);
		},
	};
}
