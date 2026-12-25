import type {ReactElement} from "react";

import {attachContext} from "../../lib/context-attach";
import {ContextMenu, ContextMenuTrigger, MenuContent} from "../ui/menu";
import {type AttachmentTriggerProps, useAttachmentMenu} from "../use-attachment-menu";
import {FileActionsMenuItems} from "./file-actions-menu";

interface AttachmentFileContextMenuProps
{
	/** Absolute path of the file or folder, without a trailing slash. */
	path: string;
	isDirectory: boolean;
	cwd: string | undefined;
	/** The session Attach as context adds the file to. */
	sessionId: string;
	children: ReactElement<AttachmentTriggerProps>;
}

/** Upstream `zn` with surface "attachment": a sent file tile's file actions. A folder never offers Show in Finder. */
export function AttachmentFileContextMenu({
	path,
	isDirectory,
	cwd,
	sessionId,
	children,
}: AttachmentFileContextMenuProps)
{
	const {gone, onOpenChange, trigger, popupProps} = useAttachmentMenu(children, isDirectory ? undefined : path);
	return (
		<ContextMenu onOpenChange={onOpenChange}>
			<ContextMenuTrigger render={trigger} />
			<MenuContent popupProps={popupProps}>
				<FileActionsMenuItems
					path={path}
					cwd={cwd}
					isDirectory={isDirectory}
					surface="attachment"
					reveal={isDirectory ? "none" : "checked"}
					gone={gone}
					onAttachContext={(attachment) =>
					{
						attachContext(sessionId, attachment);
					}}
				/>
			</MenuContent>
		</ContextMenu>
	);
}
