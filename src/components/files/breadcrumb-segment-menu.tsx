import type {ReactElement} from "react";

import {usePathGoneCheck} from "../../hooks/use-path-gone-check";
import type {AttachContextHandler} from "../../lib/context-attach";
import {SUPPRESS_NATIVE_MENU_POPUP_PROPS} from "../../lib/native-context-menu";
import {ContextMenu, ContextMenuTrigger, MenuContent, MenuItem} from "../ui/menu";
import {FileActionsMenuItems} from "./file-actions-menu";
import {relativeToCwd} from "./mention-path";

/** What every segment's menu shares. */
export interface BreadcrumbMenuActions
{
	cwd: string | undefined;
	onAttachContext: AttachContextHandler | undefined;
	/** Shows a path in the Files tree, a folder's with a trailing slash; undefined without a tree. */
	onRevealInTree: ((path: string) => void) | undefined;
}

/**
 * Upstream's segment menu (`Kt`): the shared file actions, then Show in file tree for a path inside the working
 * directory. A folder outside it has no Open in ▸ or Show in Finder.
 */
export function BreadcrumbSegmentMenu({
	path,
	isDirectory,
	actions: {cwd, onAttachContext, onRevealInTree},
	children,
}: {
	/** Absolute path, without a trailing slash. */
	path: string;
	isDirectory: boolean;
	actions: BreadcrumbMenuActions;
	/** The segment, which becomes the menu's trigger. */
	children: ReactElement;
})
{
	const {gone, onOpenChange} = usePathGoneCheck(path);
	const insideCwd = relativeToCwd(path, cwd) !== null;
	return (
		<ContextMenu onOpenChange={onOpenChange}>
			<ContextMenuTrigger render={children} />
			<MenuContent popupProps={SUPPRESS_NATIVE_MENU_POPUP_PROPS}>
				<FileActionsMenuItems
					path={path}
					cwd={cwd}
					isDirectory={isDirectory}
					surface="file_breadcrumb"
					openIn={!isDirectory || cwd === undefined || insideCwd}
					gone={gone}
					onAttachContext={onAttachContext}
				/>
				{onRevealInTree !== undefined && insideCwd && !gone && (
					<MenuItem
						onSelect={() =>
						{
							onRevealInTree(isDirectory ? `${path}/` : path);
						}}
					>
						Show in file tree
					</MenuItem>
				)}
			</MenuContent>
		</ContextMenu>
	);
}
