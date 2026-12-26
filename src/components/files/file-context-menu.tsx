import {useQuery, useQueryClient} from "@tanstack/react-query";
import type {ReactNode} from "react";

import {useIsMac} from "../../hooks/use-is-mac";
import {fileViewQueryOptions} from "../../lib/api/file";
import type {AttachContextHandler, ContextAttachment} from "../../lib/context-attach";
import {canMentionPath} from "../../lib/file-mentions";
import type {FileTabsAction} from "../../lib/file-tabs";
import {requestFindInFile} from "../../lib/find-in-file-request";
import {CopySubmenu, FileActionsMenuItems, OpenInSubmenu, ShowInFinderItem} from "./file-actions-menu";
import {lossyCopyWarning, useCopyToClipboard} from "./use-copy-to-clipboard";
import {type LoadedText, useDownloadFile} from "./use-download-file";
import {MenuItem, MenuSeparator} from "../ui/menu";
import {mentionPath, relativeToCwd} from "./mention-path";
import type {HistoryDepths} from "./source-editor";

/*
 * The Files pane's right-click menus, copied from claude.ai/code: tree rows,
 * open-file tabs and the viewer share "Attach as context" and Copy ▸, and each
 * surface adds its own actions below them.
 */

interface SharedItemsProps
{
	/** Absolute path of the file or folder. */
	path: string;
	cwd: string | undefined;
	/**
	 * What "Attach as context" attaches; the item is hidden without `onAttachContext`, and for a whole file whose
	 * path can't be mentioned.
	 */
	attachment: ContextAttachment;
	onAttachContext: AttachContextHandler | undefined;
	/** Show ⇧⌘L beside "Attach as context", where the shortcut applies. */
	attachShortcut?: string | undefined;
	/** Rows after "Attach as context". */
	children?: ReactNode;
	/** Offer Absolute path under Copy ▸; file tabs, like claude.ai/code, don't. */
	absolutePath?: boolean;
}

/** Attach as context · {children} · Copy ▸ {Absolute path?, Relative path, Filename}. */
function SharedItems({
	path,
	cwd,
	attachment,
	onAttachContext,
	attachShortcut,
	children,
	absolutePath = true,
}: SharedItemsProps)
{
	const attachable = attachment.kind !== "file" || (attachment.path !== undefined && canMentionPath(attachment.path));
	return (
		<>
			{onAttachContext !== undefined && attachable && (
				<MenuItem
					onSelect={() =>
					{
						onAttachContext(attachment);
					}}
					{...(attachShortcut === undefined
						? {}
						:
							{
								shortcut: attachShortcut,
							})}
				>
					Attach as context
				</MenuItem>
			)}
			{children}
			<CopySubmenu path={path} cwd={cwd} absolutePath={absolutePath} />
		</>
	);
}

interface TreeRowMenuItemsProps
{
	path: string;
	cwd: string;
	isDirectory: boolean;
	onAttachContext: AttachContextHandler | undefined;
}

/** Upstream `En`'s desktop rows: Attach as context · Copy ▸ · ─ · Open in ▸ · Show in Finder. */
export function TreeRowMenuItems({path, cwd, isDirectory, onAttachContext}: TreeRowMenuItemsProps)
{
	return (
		<FileActionsMenuItems
			path={path}
			cwd={cwd}
			isDirectory={isDirectory}
			surface="file_browser"
			onAttachContext={onAttachContext}
		/>
	);
}

function CopyContentsItem({readLoaded}: {readLoaded: (() => LoadedText) | undefined})
{
	const copy = useCopyToClipboard();
	return (
		<MenuItem
			disabled={readLoaded === undefined}
			onSelect={() =>
			{
				if (readLoaded === undefined) return;
				const loaded = readLoaded();
				copy(loaded.text, lossyCopyWarning(loaded));
			}}
		>
			Copy file contents
		</MenuItem>
	);
}

function DownloadItem({path, readLoaded}: {path: string; readLoaded: (() => LoadedText) | undefined})
{
	const download = useDownloadFile();
	return (
		<MenuItem
			onSelect={() =>
			{
				download(path, readLoaded?.());
			}}
		>
			Download file
		</MenuItem>
	);
}

interface TabMenuItemsProps
{
	path: string;
	cwd: string | undefined;
	onAttachContext: AttachContextHandler | undefined;
	onRevealInTree: ((path: string) => void) | undefined;
	dispatch: (action: FileTabsAction) => void;
}

/**
 * claude.ai/code's file tab menu. Find, Copy file contents, Download and
 * Reload appear only once the file's content has loaded.
 */
export function TabMenuItems({path, cwd, onAttachContext, onRevealInTree, dispatch}: TabMenuItemsProps)
{
	const queryClient = useQueryClient();
	const file = useQuery(
		{
			...fileViewQueryOptions(path),
			enabled: false,
		},
	);
	const data = file.data;
	// The last loaded or saved text: with autosave off, an open editor's unsaved edits are not in it.
	const readLoaded =
		data?.kind === "text"
			? () => (
				{
					text: data.content,
					lossy: data.lossy === true,
					editable: data.writable === true,
				})
			: undefined;
	return (
		<>
			<SharedItems
				path={path}
				cwd={cwd}
				attachment={
				{
					kind: "file",
					path: mentionPath(path, cwd),
				}}
				onAttachContext={onAttachContext}
				absolutePath={false}
			/>
			<MenuSeparator />
			<MenuItem
				disabled={onRevealInTree === undefined || relativeToCwd(path, cwd) === null}
				onSelect={() => onRevealInTree?.(path)}
			>
				Reveal in file tree
			</MenuItem>
			{data !== undefined && (
				<>
					<MenuSeparator />
					<MenuItem
						onSelect={() =>
						{
							dispatch(
								{
									type: "reveal",
									path,
								},
							);
							requestFindInFile(path);
						}}
					>
						Find in file
					</MenuItem>
					<CopyContentsItem readLoaded={readLoaded} />
					<DownloadItem path={path} readLoaded={readLoaded} />
					<MenuItem
						onSelect={() =>
							void queryClient.invalidateQueries(
								{
									queryKey: ["file", path],
								},
							)
						}
					>
						Reload file
					</MenuItem>
				</>
			)}
		</>
	);
}

interface TabCloseItemsProps
{
	path: string;
	/** A preview (italic) tab offers Keep open. */
	preview: boolean;
	dispatch: (action: FileTabsAction) => void;
}

/** The Files pane's own strip ends its tab menu with these; the side panel's strip has close rows of its own. */
export function TabCloseItems({path, preview, dispatch}: TabCloseItemsProps)
{
	return (
		<>
			<MenuSeparator />
			{preview && (
				<MenuItem
					onSelect={() =>
					{
						dispatch(
							{
								type: "pin",
								path,
							},
						);
					}}
				>
					Keep open
				</MenuItem>
			)}
			<MenuItem
				onSelect={() =>
				{
					dispatch(
						{
							type: "close",
							path,
						},
					);
				}}
			>
				Close file
			</MenuItem>
		</>
	);
}

/** The source editor's actions, when the right-click landed in it. */
export interface SourceEditorMenuActions
{
	/** The selection when the menu opened; copying an empty one is a no-op, like upstream. */
	selectedText: string;
	/** Undo and Redo, with their depths when the menu opened; absent for a read-only file. */
	history?:
		|
		  {
				depths: HistoryDepths;
				onUndo: () => void;
				onRedo: () => void;
		  }
		| undefined;
	onSelectAll: () => void;
	onGoToLine: () => void;
	/** "Add comment" on these lines; absent where the file takes no comments. */
	comment?:
		|
		  {
				label: string;
				onAdd: () => void;
		  }
		| undefined;
}

/**
 * Upstream `Md`'s editor rows, in groups: Undo ⌘Z, Redo ⇧⌘Z (Ctrl+Y off the Mac) · Copy ⌘C · Select all ⌘A ·
 * Go to line ⌃G.
 */
function SourceEditorItems({selectedText, history, onSelectAll, onGoToLine}: SourceEditorMenuActions)
{
	const copy = useCopyToClipboard();
	const isMac = useIsMac();
	return (
		<>
			<MenuSeparator />
			{history !== undefined && (
				<>
					<MenuItem shortcut="cmd+z" disabled={history.depths.undo === 0} onSelect={history.onUndo}>
						Undo
					</MenuItem>
					<MenuItem
						shortcut={isMac ? "cmd+shift+z" : "ctrl+y"}
						disabled={history.depths.redo === 0}
						onSelect={history.onRedo}
					>
						Redo
					</MenuItem>
					<MenuSeparator />
				</>
			)}
			<MenuItem
				shortcut="cmd+c"
				onSelect={() =>
				{
					copy(selectedText);
				}}
			>
				Copy
			</MenuItem>
			<MenuSeparator />
			<MenuItem shortcut="cmd+a" onSelect={onSelectAll}>
				Select all
			</MenuItem>
			<MenuSeparator />
			<MenuItem shortcut="ctrl+g" onSelect={onGoToLine}>
				Go to line
			</MenuItem>
			<MenuSeparator />
		</>
	);
}

interface ViewerMenuItemsProps
{
	path: string;
	cwd: string | undefined;
	/** Reads the shown text at the click; present when the viewer shows the file as text. */
	readLoaded: (() => LoadedText) | undefined;
	/** The line VS Code opens at. */
	line: number;
	attachment: ContextAttachment;
	onAttachContext: AttachContextHandler | undefined;
	attachShortcut: string;
	/** Present when the source editor is the target. */
	editor?: SourceEditorMenuActions | undefined;
}

export function ViewerMenuItems({
	path,
	cwd,
	readLoaded,
	line,
	attachment,
	onAttachContext,
	attachShortcut,
	editor,
}: ViewerMenuItemsProps)
{
	return (
		<>
			<SharedItems
				path={path}
				cwd={cwd}
				attachment={attachment}
				onAttachContext={onAttachContext}
				attachShortcut={attachShortcut}
			>
				{editor?.comment !== undefined && (
					<MenuItem aria-label={editor.comment.label} onSelect={editor.comment.onAdd}>
						Add comment
					</MenuItem>
				)}
			</SharedItems>
			{editor !== undefined && <SourceEditorItems {...editor} />}
			<CopyContentsItem readLoaded={readLoaded} />
			<DownloadItem path={path} readLoaded={readLoaded} />
			<MenuSeparator />
			<OpenInSubmenu path={path} line={line} />
			<ShowInFinderItem path={path} />
		</>
	);
}
