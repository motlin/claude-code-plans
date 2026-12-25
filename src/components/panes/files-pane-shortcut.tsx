import {useShortcut} from "../../hooks/use-shortcut";
import {requestFilesFocus} from "./files-filter-focus";
import {usePaneHost} from "./pane-host-context";

function isFocusInFiles(): boolean
{
	return document.activeElement?.closest('[data-pane-kind="files"]') != null;
}

/** Binds ⇧⌘F: opens the Files pane or brings focus back to it, and closes it when focus is already inside. */
export function FilesPaneShortcut()
{
	const host = usePaneHost();
	useShortcut("toggle_files", () =>
	{
		if (isFocusInFiles())
		{
			host.closePane("files");
			return;
		}
		requestFilesFocus("shortcut");
		// An open pane may sit behind another side panel tab or an expanded pane, which openPane brings it out of.
		if (host.isOpen("files")) host.openPane("files");
		else host.togglePane("files");
	});
	return null;
}
