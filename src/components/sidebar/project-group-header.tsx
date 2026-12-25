import {Ellipsis} from "lucide-react";
import {type ReactNode, useState} from "react";

import {setProjectAppearance, useProjectAppearance} from "../../lib/project-appearance-store";
import type {SessionGroup, SessionGroupRow} from "../../lib/session-groups";
import {useSettings} from "../settings-context";
import {ContextMenu, ContextMenuTrigger, Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger} from "../ui/menu";
import {KEBAB_CLASS} from "./custom-group-header";
import {GroupAppearanceSubmenu} from "./group-appearance";
import {useGroupBulkActions} from "./group-bulk-items";
import {ArchiveAllConfirm, GroupBulkMenuItems} from "./group-header-context-menu";
import {RecentsGroupBySubmenu} from "./section-view-menu";
import {useAfterMenuClose} from "./use-after-menu-close";

/** Upstream `zl` `place-unknown`: why "Other" or a project whose folder is gone can't start a session. */
const PLACE_UNKNOWN = "Where these sessions run isn’t known, so there’s nowhere to start a new one.";

/** Upstream's worked-out reason, on the Delete that stands in for its Delete all sessions (archive-only locally). */
const DELETE_REASON = "This group is made automatically, so it can’t be deleted.";

/**
 * Upstream `sx`'s reorder context for a sortable folder section: Move up below the first folder,
 * Move down above the last, and Sort A to Z once a folder order is stored.
 */
export interface ProjectReorder
{
	readonly onMoveUp?: (() => void) | undefined;
	readonly onMoveDown?: (() => void) | undefined;
	readonly onReset?: (() => void) | undefined;
}

interface HeaderRow extends SessionGroupRow
{
	archived: boolean;
}

/**
 * The label of a Folder (project) section with upstream's live folder header menu, opened by
 * right-click or the hover kebab: New session (disabled with the place-unknown reason when the
 * section has no folder) | Move up, Move down, Sort A to Z | Select all, Group by ▸, Collapse all,
 * Expand all | Icon and color ▸ | Archive all (N), Delete. A sortable folder lists only the moves it
 * can make (upstream `zC`), and the move group is gone when it can make none (Other, a lone folder).
 * Delete stands in for upstream's Delete all sessions, disabled because the app is archive-only.
 * Icon and color is a local extra with no upstream counterpart on folders.
 */
export function ProjectGroupHeader({
	group,
	sectionKeys,
	activeItemId,
	onNewSession,
	reorder,
	children,
}: {
	group: SessionGroup<HeaderRow>;
	/** Every section shown in the list, for Collapse all and Expand all. */
	sectionKeys: readonly string[];
	/** The open session, which Archive all leaves alone. */
	activeItemId: string | null;
	/** Starts a session in this project's folder, or null when it has none. */
	onNewSession: (() => void) | null;
	/** The folder's place in the folder order, or null for Other. */
	reorder: ProjectReorder | null;
	/** The label's toggle button. */
	children: ReactNode;
})
{
	const appearance = useProjectAppearance()[group.key];
	const actions = useGroupBulkActions(group, sectionKeys, activeItemId, false);
	const {settings, setSetting} = useSettings();
	const [archiveAllOpen, setArchiveAllOpen] = useState(false);
	// The composer and dialogs take focus, so they act only once the menu has closed.
	const {later, menuProps, contentProps} = useAfterMenuClose();
	const moves = [
		reorder?.onMoveUp !== undefined && (
			<MenuItem key="up" onSelect={reorder.onMoveUp}>
				Move up
			</MenuItem>
		),
		reorder?.onMoveDown !== undefined && (
			<MenuItem key="down" onSelect={reorder.onMoveDown}>
				Move down
			</MenuItem>
		),
		reorder?.onReset !== undefined && (
			<MenuItem key="reset" onSelect={reorder.onReset}>
				Sort A to Z
			</MenuItem>
		),
	].filter(Boolean);
	const items = (
		<>
			<MenuItem
				disabled={onNewSession === null}
				disabledReason={PLACE_UNKNOWN}
				onSelect={later(() => onNewSession?.())}
			>
				New session
			</MenuItem>
			{moves.length > 0 && (
				<>
					<MenuSeparator />
					{moves}
				</>
			)}
			<GroupBulkMenuItems
				actions={actions}
				onArchiveAll={later(() =>
				{
					setArchiveAllOpen(true);
				})}
				viewItems={
					<RecentsGroupBySubmenu
						prefs={settings.sessionListPrefs}
						onChange={(next) =>
						{
							setSetting("sessionListPrefs", next);
						}}
					/>
				}
				beforeArchive={
					<GroupAppearanceSubmenu
						appearance={appearance}
						onChange={(patch) =>
						{
							setProjectAppearance(group.key, patch);
						}}
					/>
				}
				afterArchive={
					<MenuItem variant="danger" disabled disabledReason={DELETE_REASON}>
						Delete
					</MenuItem>
				}
			/>
		</>
	);
	return (
		<>
			<div className="flex min-w-0 flex-1 items-center">
				<ContextMenu {...menuProps}>
					<ContextMenuTrigger className="flex min-w-0 flex-1">{children}</ContextMenuTrigger>
					<MenuContent {...contentProps}>{items}</MenuContent>
				</ContextMenu>
			</div>
			<Menu {...menuProps}>
				<MenuTrigger aria-label={`More options for ${group.label}`} data-row-action="" className={KEBAB_CLASS}>
					<Ellipsis aria-hidden="true" className="size-4" />
				</MenuTrigger>
				<MenuContent align="end" {...contentProps}>
					{items}
				</MenuContent>
			</Menu>
			<ArchiveAllConfirm
				open={archiveAllOpen}
				onOpenChange={setArchiveAllOpen}
				label={group.label}
				count={actions.archivableIds.length}
				onConfirm={actions.archiveAll}
			/>
		</>
	);
}
