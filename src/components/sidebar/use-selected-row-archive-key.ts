import {useRef} from "react";

import {useArchiveSessions} from "../../hooks/use-session-archive";
import {useShortcut} from "../../hooks/use-shortcut";
import type {SessionListItem} from "../../lib/api/sessions";
import {usePins} from "../../lib/pin-store";
import {isFilledField} from "../../lib/shortcuts/match";

/**
 * Upstream `TC`: ⇧⌘⌫ archives the open session's sidebar row. It lets the key through while a focused field
 * holds text, rows are multi-selected, an earlier press is still archiving, or the row is pinned, archived or not listed.
 */
export function useSelectedRowArchiveKey({
	activeItemId,
	selectedIds,
	sessions,
	listedIds,
}: {
	activeItemId: string | null;
	selectedIds: readonly string[];
	sessions: ReadonlyMap<string, SessionListItem>;
	/** Every session row the list holds, in display order, collapsed sections included. */
	listedIds: readonly string[];
}): void
{
	const archiveSessions = useArchiveSessions();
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
			return true;
		},
		{
			disabled:
				activeItemId === null ||
				selectedIds.length > 0 ||
				isPinned(activeItemId) ||
				sessions.get(activeItemId)?.archived === true ||
				!listedIds.includes(activeItemId),
		},
	);
}
