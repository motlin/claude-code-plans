import {revealFileInFinder} from "../../lib/api/file";
import type {AttachContextHandler} from "../../lib/context-attach";
import {canMentionPath} from "../../lib/file-mentions";
import {vscodeFolderUrl} from "../../lib/session-open-in";
import {useToast} from "../toast-context";
import {MenuItem, MenuSeparator, MenuSub, MenuSubContent, MenuSubTrigger} from "../ui/menu";
import {FILES_PANE_EXTENSION, isEditableText} from "./file-extensions";
import {mentionPath, relativeToCwd} from "./mention-path";
import {useCopyToClipboard} from "./use-copy-to-clipboard";

/*
 * claude.ai/code's shared file-actions block (`Un` in c856385e2), desktop
 * `local` variant: Attach as context · Copy ▸ · ─ · Open in ▸ · Show in Finder.
 */

/** `vscode://file/<abs>`, plus `:<line>` to open the file at that line. */
function vscodeFileUrl(path: string, line?: number): string
{
	const url = vscodeFolderUrl(path);
	return line === undefined ? url : `${url}:${line}`;
}

function baseName(path: string): string
{
	return path.slice(path.lastIndexOf("/") + 1) || path;
}

interface CopySubmenuProps
{
	/** Absolute path of the file or folder. */
	path: string;
	cwd: string | undefined;
	/** Offer Absolute path; file tabs, like claude.ai/code, don't. */
	absolutePath?: boolean;
	/** The Relative path row's value when it isn't relative to `cwd` (a diff path is relative to the repo root). */
	relativePath?: string | undefined;
}

/** Upstream `Xu`: Copy ▸ {Absolute path, Relative path (hidden outside the cwd), Filename}. */
export function CopySubmenu({path, cwd, absolutePath = true, relativePath}: CopySubmenuProps)
{
	const copy = useCopyToClipboard();
	const relPath = relativePath ?? relativeToCwd(path, cwd);
	return (
		<MenuSub>
			<MenuSubTrigger>Copy</MenuSubTrigger>
			{/* Upstream's Xu passes sideOffset -4: the popup's edge sits on the Copy row's edge. */}
			<MenuSubContent sideOffset={-4}>
				{absolutePath && (
					<MenuItem
						onSelect={() =>
						{
							copy(path);
						}}
					>
						Absolute path
					</MenuItem>
				)}
				{relPath !== null && (
					<MenuItem
						onSelect={() =>
						{
							copy(relPath);
						}}
					>
						Relative path
					</MenuItem>
				)}
				<MenuItem
					onSelect={() =>
					{
						copy(baseName(path));
					}}
				>
					Filename
				</MenuItem>
			</MenuSubContent>
		</MenuSub>
	);
}

type FileActionsSurface = "transcript" | "composer" | "attachment" | "file_browser" | "file_breadcrumb";

interface FileActionsMenuItemsProps
{
	/** Absolute path of the file or folder. */
	path: string;
	cwd: string | undefined;
	isDirectory?: boolean;
	/** The line VS Code opens at. */
	line?: number;
	surface: FileActionsSurface;
	/** False hides Attach as context, as upstream's composer chips do. */
	attach?: boolean;
	/** Lead with a separator, for rows rendered above the block. */
	separatorBefore?: boolean;
	/** False hides Open in ▸ and Show in Finder. */
	openIn?: boolean;
	/** The file is gone: hide Open in ▸ and Show in Finder. */
	gone?: boolean;
	/** "none" never offers Show in Finder, as on upstream's sent folders; "checked" hides it only when `gone`. */
	reveal?: "checked" | "none";
	onAttachContext?: AttachContextHandler | undefined;
	/** Offers Open in ▸ Files pane (transcript html/svg/pdf/video). */
	onOpenInFilesPane?: (() => void) | undefined;
	/** Offers Open in ▸ Default app (transcript files inside the cwd). */
	onOpenInDefaultApp?: (() => void) | undefined;
}

/** Upstream `hn`'s `revealItem`: a sibling row after Open in ▸, never an Open in ▸ target. */
export function ShowInFinderItem({path}: {path: string})
{
	const toast = useToast();
	return (
		<MenuItem
			onSelect={() =>
			{
				revealFileInFinder(path).catch(() =>
				{
					toast(
						{
							kind: "error",
							message: "Couldn’t show this in Finder. It may have been deleted or moved.",
						},
					);
				});
			}}
		>
			Show in Finder
		</MenuItem>
	);
}

interface OpenInSubmenuProps
{
	path: string;
	line?: number | undefined;
	isDirectory?: boolean;
	/** Open in ▸ Files pane, or undefined to omit it. */
	onOpenInFilesPane?: (() => void) | undefined;
	/** Open in ▸ Default app, or undefined to omit it. */
	onOpenInDefaultApp?: (() => void) | undefined;
}

/** Upstream `hn`'s `editorItems`: editors, then ─ and the extra targets; omitted when empty. */
export function OpenInSubmenu({
	path,
	line,
	isDirectory = false,
	onOpenInFilesPane,
	onOpenInDefaultApp,
}: OpenInSubmenuProps)
{
	const showEditor = isDirectory || isEditableText(path);
	const showExtra = onOpenInFilesPane !== undefined || onOpenInDefaultApp !== undefined;
	if (!showEditor && !showExtra) return null;
	return (
		<MenuSub>
			<MenuSubTrigger>Open in</MenuSubTrigger>
			<MenuSubContent>
				{showEditor && (
					<MenuItem onSelect={() => window.open(vscodeFileUrl(path, line), "_self")}>VS Code</MenuItem>
				)}
				{showEditor && showExtra && <MenuSeparator />}
				{onOpenInFilesPane !== undefined && <MenuItem onSelect={onOpenInFilesPane}>Files pane</MenuItem>}
				{onOpenInDefaultApp !== undefined && <MenuItem onSelect={onOpenInDefaultApp}>Default app</MenuItem>}
			</MenuSubContent>
		</MenuSub>
	);
}

export function FileActionsMenuItems({
	path,
	cwd,
	isDirectory = false,
	line,
	surface,
	attach = true,
	separatorBefore = false,
	openIn = true,
	gone = false,
	reveal = "checked",
	onAttachContext,
	onOpenInFilesPane,
	onOpenInDefaultApp,
}: FileActionsMenuItemsProps)
{
	const relPath = relativeToCwd(path, cwd);
	const mention = `${mentionPath(path, cwd)}${isDirectory ? "/" : ""}`;
	const showFilesPane =
		onOpenInFilesPane !== undefined && surface === "transcript" && FILES_PANE_EXTENSION.test(path);
	const showDefaultApp =
		onOpenInDefaultApp !== undefined && surface === "transcript" && !isDirectory && relPath !== null;
	return (
		<>
			{separatorBefore && <MenuSeparator />}
			{attach && onAttachContext !== undefined && canMentionPath(mention) && (
				<MenuItem
					onSelect={() =>
					{
						onAttachContext(
							{
								kind: "file",
								path: mention,
							},
						);
					}}
				>
					Attach as context
				</MenuItem>
			)}
			<CopySubmenu path={path} cwd={cwd} />
			{openIn && !gone && (
				<>
					<MenuSeparator />
					<OpenInSubmenu
						path={path}
						line={line}
						isDirectory={isDirectory}
						onOpenInFilesPane={showFilesPane ? onOpenInFilesPane : undefined}
						onOpenInDefaultApp={showDefaultApp ? onOpenInDefaultApp : undefined}
					/>
					{reveal === "checked" && <ShowInFinderItem path={path} />}
				</>
			)}
		</>
	);
}
