import {useShortcut} from "../../hooks/use-shortcut";
import {requestFilesFocus} from "./files-filter-focus";
import {usePaneHost} from "./pane-host-context";

/** Binds ⇧⌘F: toggle the Files pane, focusing its filter when it opens. */
export function FilesPaneShortcut()
{
	const host = usePaneHost();
	useShortcut("toggle_files", () =>
	{
		if (!host.isOpen("files")) requestFilesFocus("filter");
		host.togglePane("files");
	});
	return null;
}
