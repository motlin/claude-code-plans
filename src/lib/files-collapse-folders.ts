export const COLLAPSE_FOLDERS_LABEL = "Collapse all folders";

const COLLAPSE_FOLDERS_REASON =
{
	hidden: "Show the file tree to collapse its folders.",
	noTree: "There is no file tree to collapse right now.",
	closed: "There are no open folders to collapse.",
} as const;

/** What the mounted file tree reports to the Files header (upstream's `fileBrowserTree`). */
export interface FileTreeRegistration
{
	hasOpenFolder: boolean;
}

/** Upstream's `lE`: whether "Collapse all folders" is disabled, and the reason it shows while it is. */
export function collapseFoldersState(
	treeShown: boolean,
	tree: FileTreeRegistration | null,
):
{
	disabled: boolean;
	disabledReason: string;
}
{
	return {
		disabled: !treeShown || tree?.hasOpenFolder !== true,
		disabledReason: COLLAPSE_FOLDERS_REASON[treeShown ? (tree === null ? "noTree" : "closed") : "hidden"],
	};
}
