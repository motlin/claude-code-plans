import {useNavigate} from "@tanstack/react-router";
import {useRef} from "react";

import {useArchiveSessions} from "../../hooks/use-session-archive";
import {useShortcut} from "../../hooks/use-shortcut";
import type {SessionListItem} from "../../lib/api/sessions";
import {usePins} from "../../lib/pin-store";
import {isFilledField} from "../../lib/shortcuts/match";
import {adjacentRowAfterArchive} from "../../lib/sidebar-adjacent-row";

/**
 * Upstream `TC`: ⇧⌘⌫ archives the open session's sidebar row and opens the adjacent one, or home. It lets the key
 * through while a focused field holds text, rows are multi-selected, an earlier press is still archiving, or the row
 * is pinned, archived or not on screen.
 */
export function useSelectedRowArchiveKey({
	activeItemId,
	selectedIds,
	sessions,
	onScreenIds,
}: {
	activeItemId: string | null;
	selectedIds: readonly string[];
	sessions: ReadonlyMap<string, SessionListItem>;
	/** The session rows on screen, in display order, like the DOM rows upstream reads: a collapsed section's open row only. */
	onScreenIds: readonly string[];
}): void
{
	const archiveSessions = useArchiveSessions();
	const navigate = useNavigate();
	const {isPinned} = usePins();
	const archiving = useRef(false);
	useShortcut(
		"archive_selected_row",
		() =>
		{
			if (activeItemId === null || archiving.current || isFilledField(document.activeElement)) return false;
			archiving.current = true;
			void archiveSessions([activeItemId]).finally(() =>
			{
				archiving.current = false;
			});
			const adjacent = adjacentRowAfterArchive(
				onScreenIds,
				activeItemId,
				(id) => sessions.get(id)?.archived === true,
			);
			void navigate(
				adjacent === null
					?
						{
							to: "/",
							replace: true,
						}
					:
						{
							to: "/session/$id",
							params:
							{
								id: adjacent,
							},
							replace: true,
						},
			);
			return true;
		},
		{
			disabled:
				activeItemId === null ||
				selectedIds.length > 0 ||
				isPinned(activeItemId) ||
				sessions.get(activeItemId)?.archived === true ||
				!onScreenIds.includes(activeItemId),
		},
	);
}
