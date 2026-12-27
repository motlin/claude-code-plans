import {useQuery, useQueryClient} from "@tanstack/react-query";
import {Code, Eye, FileX} from "lucide-react";
import
{
	type CSSProperties,
	type MouseEvent,
	type ReactNode,
	type RefObject,
	Suspense,
	useContext,
	useMemo,
	useRef,
	useState,
} from "react";
import {createPortal} from "react-dom";

import {useShortcut, useShortcutKeys} from "../../hooks/use-shortcut";
import {useHighlightedLines} from "../../hooks/use-shiki";
import {useTurnEnd} from "../../hooks/use-turn-end";

import {ApiResponseError} from "../../lib/api/client";
import {fileContentUrl, fileViewQueryOptions, rereadOpenFiles} from "../../lib/api/file";
import type {AttachContextHandler, ContextAttachment} from "../../lib/context-attach";
import {formatFileSize, imageContentType, isMarkdownPath, normalizeFileTabSize} from "../../lib/file-preview";
import {editableMarkdownTarget} from "../../lib/file-edit";
import {fileRefTexts} from "../../lib/client-markdown";
import {requestDiffRefresh} from "../../lib/diff-auto-refresh";
import {splitByteOrderMark} from "../../lib/line-endings";
import {fromMdSlug} from "../../lib/md-slug";
import {sourceEditorMemoryKey} from "../../lib/source-editor-memory";
import {useResolvedFileRefs} from "../use-resolved-file-refs";
import {FileTypeIcon} from "../file-type-icon";
import {FileViewer} from "../file-viewer";
import {fileViewerLanguage} from "../file-viewer-utils";
import {DocumentDiagrams} from "../diagram-lightbox";
import {MarkdownArticle} from "../markdown-article";
import {SegmentedControl} from "../settings/segmented-control";
import {SessionRespondingContext} from "../session-responding-context";
import {useSettings} from "../settings-context";
import {ContextMenu, ContextMenuTrigger, MenuContent} from "../ui/menu";
import {useCopyToClipboard} from "./use-copy-to-clipboard";
import {type SourceEditorMenuActions, ViewerMenuItems} from "./file-context-menu";
import {PanePagesContext} from "../panes/pane-pages-context";
import {mentionPath} from "./mention-path";
import {FileButtons} from "./file-buttons";
import type {BreadcrumbFolder} from "./breadcrumb-folder-popover";
import {PathBreadcrumb} from "./path-breadcrumb";
import {useMarkdownEdit} from "./markdown-edit";
import {SaveErrorBanner} from "./save-error-banner";
import {GoToLineBar} from "./go-to-line-bar";
import {LazySourceEditor} from "./lazy-source-editor";
import {useDownloadFile} from "./use-download-file";
import {useCodeLinkOpener} from "./use-code-link-opener";
import {useFileComments} from "./use-file-comments";
import {useFindInFile} from "./use-find-in-file";
import type {HistoryDepths, LineSpan, SourceEditorHandle} from "./source-editor";
import {useSourceFileSave} from "./use-source-file-save";
import {CdsButton} from "../ui/button";
import {SUPPRESS_NATIVE_MENU_POPUP_PROPS} from "../../lib/native-context-menu";
import {BOX_ROOM_SCROLL_CLASS} from "../panes/pane-classes";

/**
 * Sibling `.md` links render under this prefix; a click handler resolves them
 * against the file's own directory, since file routes are keyed by an opaque
 * path token rather than a directory and slug.
 */
const SIBLING_MD_BASE = "/__file-sibling";
const VIEWER_HOST_CLASS = "h-full overflow-hidden text-code [&_.cm-editor]:h-full";
const VIEWER_HOST_STYLE: CSSProperties =
{
	contain: "size layout",
};

/** Upstream's "File view mode" segments. */
const FILE_VIEW_MODES = [
	{
		value: "normal",
		label: "Preview",
		icon: <Eye aria-hidden="true" />,
	},
	{
		value: "raw",
		label: "Code",
		icon: <Code aria-hidden="true" />,
	},
] as const;

/** Where a host with its own header row draws the viewer's path and buttons; null until each element mounts. */
export interface FileViewHeaderSlots
{
	lead: HTMLElement | null;
	actions: HTMLElement | null;
}

export interface FileViewProps
{
	/** Absolute path of the file. */
	path: string;
	/** Working directory; paths inside it show and copy relative to it. */
	cwd?: string | undefined;
	line?: number | undefined;
	endLine?: number | undefined;
	/** A new value jumps to `line` again. */
	scrollNonce?: number | undefined;
	/** The content search query that opened the file, handed to find in file. */
	findQuery?: string | undefined;
	/** Follow `#L<n>` in the page URL; only the full-page `/file/$` route owns the hash. */
	hashNavigation?: boolean;
	/** The session whose working directory the header path's folder popovers list, and which line comments go to. */
	sessionId?: string | undefined;
	/** Opens another file, such as a sibling `.md` link in rendered markdown; `pin` keeps its tab. */
	onOpenFile?: BreadcrumbFolder["onOpenFile"] | undefined;
	/** Sends an "Attach as context" snippet to the chat input; without it the viewer offers none. */
	onAttachContext?: AttachContextHandler | undefined;
	/** Shows a file, or a folder with a trailing slash, in the Files tree; without it the header path offers none. */
	onRevealInTree?: ((path: string) => void) | undefined;
	/** Starting an edit of a plan or memory; the Files pane pins the tab. */
	onEditStart?: (() => void) | undefined;
	/** Whether the file has unsaved edits, for the pane's leave-tab guard. */
	onDirtyChange?: ((dirty: boolean) => void) | undefined;
	/** The focusable element around the file's content, for a host that moves focus to it. */
	viewerRef?: RefObject<HTMLDivElement | null> | undefined;
	/** Without them (the full-page route) the viewer draws its own subheader. */
	headerSlots?: FileViewHeaderSlots | undefined;
}

function displayPath(path: string, cwd: string | undefined): string
{
	if (cwd === undefined) return path;
	const prefix = `${cwd.replace(/\/+$/, "")}/`;
	return path.startsWith(prefix) ? path.slice(prefix.length) : path;
}

function directoryOf(path: string): string
{
	return path.slice(0, path.lastIndexOf("/"));
}

/** The subheader's `dir / dir / name` breadcrumb, which copies the path when clicked. */
function Breadcrumb({path}: {path: string})
{
	const copy = useCopyToClipboard();
	const segments = path.split("/");
	return (
		<button
			type="button"
			aria-label={`Copy path ${path}`}
			onClick={() =>
			{
				copy(path);
			}}
			className="-mx-0.75 flex min-w-0 flex-1 cursor-pointer rounded-r3 text-left text-pane text-secondary hover:bg-fill-ghost-hover"
		>
			<span className="-mx-1 -my-1 flex min-w-0 overflow-x-auto px-1 py-1 whitespace-nowrap [direction:rtl] [scrollbar-width:none]">
				<span dir="ltr" className="flex min-w-full shrink-0 items-baseline">
					{segments.map((segment, index) =>
					{
						const isName = index === segments.length - 1;
						return (
							<span key={index} className="flex shrink-0 items-baseline">
								{segment !== "" && (
									<span
										data-breadcrumb-segment=""
										title={segments.slice(0, index + 1).join("/")}
										className={`shrink-0 px-0.75 ${isName ? "" : "text-ink-muted"}`}
									>
										{segment}
									</span>
								)}
								{!isName && <span className="shrink-0 text-ink-muted">/</span>}
							</span>
						);
					})}
				</span>
			</span>
		</button>
	);
}

const NO_SESSION_PATHS: readonly string[] = [];

/**
 * Rendered markdown whose inline-code paths that name existing files become
 * buttons opening them, resolved against the file's directory, then the cwd.
 */
function LinkedMarkdown({
	markdown,
	path,
	cwd,
	onOpenFile,
}: {
	markdown: string;
	path: string;
	cwd: string | undefined;
	onOpenFile: BreadcrumbFolder["onOpenFile"];
})
{
	const texts = useMemo(() => fileRefTexts(markdown), [markdown]);
	const refs = useResolvedFileRefs(texts, NO_SESSION_PATHS, [directoryOf(path), cwd]);
	return (
		<MarkdownArticle
			markdown={markdown}
			diagrams
			mdLinkBase={SIBLING_MD_BASE}
			fileRefs={refs.size === 0 ? undefined : refs}
			onFileRef={(ref) =>
			{
				onOpenFile(
					ref.path,
					{
						pin: false,
					},
				);
			}}
		/>
	);
}

function ViewerMessage({
	title,
	detail,
	fileName,
	children,
}: {
	title: string;
	detail?: string;
	fileName?: string;
	children?: ReactNode;
})
{
	return (
		<div className="flex h-full flex-col items-center justify-center gap-3 px-4 py-4 text-center">
			{fileName === undefined ? (
				<FileX aria-hidden="true" className="size-7 text-t6" />
			) : (
				<FileTypeIcon
					fileName={fileName}
					size="xl"
					className="text-ink-muted"
					fallback={<FileX aria-hidden="true" className="size-7 text-ink-muted" />}
				/>
			)}
			<div className="flex flex-col items-center gap-1">
				<p className="max-w-[36ch] text-pretty break-words text-body text-primary">{title}</p>
				{detail !== undefined && (
					<p className="max-w-[36ch] text-pretty break-all text-footnote text-t6">{detail}</p>
				)}
			</div>
			{children !== undefined && (
				<div className="flex flex-wrap items-center justify-center gap-1">{children}</div>
			)}
		</div>
	);
}

function ImageView({path}: {path: string})
{
	const [failed, setFailed] = useState(false);
	if (failed)
	{
		return (
			<ViewerMessage
				title="This image couldn’t be loaded. It may be too large, or it may have been deleted or moved."
				fileName={path}
			/>
		);
	}
	return (
		<div className="flex h-full items-center justify-center overflow-auto p-3">
			<img
				alt={path.slice(path.lastIndexOf("/") + 1)}
				src={fileContentUrl(path)}
				onError={() =>
				{
					setFailed(true);
				}}
				className="max-h-full max-w-full object-contain"
			/>
		</div>
	);
}

function lineNumberOf(node: Node): number | null
{
	const element = node instanceof Element ? node : node.parentElement;
	const row = element?.closest<HTMLElement>('[role="row"][id^="L"]');
	if (row === null || row === undefined) return null;
	const line = Number(row.id.slice(1));
	return Number.isSafeInteger(line) && line > 0 ? line : null;
}

/**
 * The attachment for the page selection when it lies inside `container`:
 * whole source lines with their `#L` range, or the selected text of rendered
 * markdown. Null without such a selection.
 */
function selectionAttachment(
	container: HTMLElement | null,
	path: string,
	cwd: string | undefined,
	content: string | undefined,
	editor: SourceEditorHandle | null,
): ContextAttachment | null
{
	const lines = editor?.hasFocus() === true ? editor.selectedLines() : null;
	if (lines !== null)
	{
		return {
			kind: "selection",
			path: mentionPath(path, cwd),
			range:
			{
				start: lines.start,
				end: lines.end,
			},
			text: lines.text,
			language: fileViewerLanguage(path),
		};
	}
	const selection = window.getSelection();
	if (container === null || selection === null || selection.rangeCount === 0) return null;
	const range = selection.getRangeAt(0);
	if (range.collapsed || !container.contains(range.commonAncestorContainer)) return null;
	const mention = mentionPath(path, cwd);
	const start = lineNumberOf(range.startContainer);
	const end = lineNumberOf(range.endContainer);
	if (start !== null && end !== null && content !== undefined)
	{
		return {
			kind: "selection",
			path: mention,
			range:
			{
				start,
				end,
			},
			text: content
				.split("\n")
				.slice(start - 1, end)
				.join("\n"),
			language: fileViewerLanguage(path),
		};
	}
	const text = selection.toString();
	if (text.trim() === "") return null;
	return {
		kind: "selection",
		path: mention,
		text,
		language: null,
	};
}

function addCommentLabel({start, end}: LineSpan): string
{
	return start === end ? `Add comment on line ${start}` : `Add comment on lines ${start}–${end}`;
}

function isNotFound(error: unknown): boolean
{
	return error instanceof ApiResponseError && error.status === 404;
}

/**
 * The one file viewer, used by the Files pane and the full-page `/file/$`
 * route: the path and file buttons (in the host's header slots, or a subheader
 * with a Copy path breadcrumb), rendered markdown with a Preview/Code switch,
 * Shiki source with wrap and tab size from the Files ⋯ menu, images, and the
 * binary / too-large states.
 */
export function FileView({
	path,
	cwd,
	line,
	endLine,
	scrollNonce,
	findQuery,
	hashNavigation = false,
	sessionId,
	onOpenFile,
	onAttachContext,
	onRevealInTree,
	onEditStart,
	onDirtyChange,
	viewerRef: hostViewerRef,
	headerSlots,
}: FileViewProps)
{
	const {settings} = useSettings();
	const [forceText, setForceText] = useState(false);
	const [showSource, setShowSource] = useState(false);
	const isImage = imageContentType(path) !== null;
	const markdown = isMarkdownPath(path);
	const queryClient = useQueryClient();
	const [holdsDraft, setHoldsDraft] = useState(false);
	const file = useQuery(
		{
			...fileViewQueryOptions(path, forceText),
			enabled: !isImage,
			refetchOnWindowFocus: !holdsDraft,
			meta:
			{
				skipWriteRefetch: holdsDraft,
			},
		},
	);
	// Catches what no edit result names, such as a shell command's writes.
	useTurnEnd(sessionId, useContext(SessionRespondingContext), () =>
	{
		rereadOpenFiles(queryClient, new Set([path]));
	});
	const ownViewerRef = useRef<HTMLDivElement>(null);
	const viewerRef = hostViewerRef ?? ownViewerRef;
	const editorRef = useRef<SourceEditorHandle>(null);
	const [menuSelection, setMenuSelection] = useState<ContextAttachment | null>(null);
	const [menuEditor, setMenuEditor] = useState<
	{
		selectedText: string;
		historyDepths: HistoryDepths;
		commentLines: LineSpan | null;
	} | null>(null);
	/**
	 * "Add comment" was picked. A row that was not highlighted takes focus a frame after its click, so the comment
	 * opens (and takes focus) once the menu has closed, and the closing menu must not hand focus back.
	 */
	const [commentAfterClose, setCommentAfterClose] = useState(false);
	const [goToLine, setGoToLine] = useState<
	{
		focusRequest: number;
	} | null>(null);
	const [caret, setCaret] = useState(
		{
			line: 1,
			lines: 1,
		},
	);
	const attachKeys = useShortcutKeys("attach_selection");
	// A failed reread keeps what was read before, unless the file is gone and has no draft.
	const data = isNotFound(file.error) && !holdsDraft ? undefined : file.data;
	const textData = data?.kind === "text" ? data : undefined;
	const content = textData?.content;
	const download = useDownloadFile();
	// Upstream's desktop local session: a writable text file edits in place, with no Edit button.
	const editable = textData?.writable === true;
	const readLoaded =
		textData === undefined
			? undefined
			: () => (
				{
					text: editorRef.current?.getValue() ?? textData.content,
					lossy: textData.lossy === true,
					editable,
				});
	const lossy = editable && textData.lossy === true;
	const sourceSave = useSourceFileSave(
		{
			path,
			queryKey: fileViewQueryOptions(path, forceText).queryKey,
			file:
				textData === undefined
					? undefined
					:
						{
							content: textData.content,
							etag: textData.etag ?? null,
						},
			editable,
			lossy,
			editorRef,
			onEditStart,
			onDirtyChange,
			onSaved: () =>
			{
				if (sessionId !== undefined) requestDiffRefresh(sessionId, "file_saved");
			},
		},
	);
	const edit = useMarkdownEdit(
		{
			path,
			target: markdown && content !== undefined && !editable ? editableMarkdownTarget(path) : null,
			fileVersion: file.dataUpdatedAt,
			onEditStart,
			onDirtyChange,
		},
	);
	const editing = sourceSave.dirty || edit.editor !== null;
	if (editing !== holdsDraft) setHoldsDraft(editing);
	const sourceMode = edit.editor === null && content !== undefined && content !== "" && (!markdown || showSource);
	// detectLanguage leaves markdown out for diffs; source mode still highlights it like upstream.
	const language = fileViewerLanguage(path) ?? (markdown ? "markdown" : null);
	const comments = useFileComments(sessionId, mentionPath(path, cwd), language);
	const linkOpener = useCodeLinkOpener(path, directoryOf(path), sessionId, onOpenFile);
	// A comment tile reveals its card, which only the source view shows.
	const [wasRevealed, setWasRevealed] = useState(false);
	if (comments.revealed !== wasRevealed)
	{
		setWasRevealed(comments.revealed);
		if (comments.revealed) setShowSource(true);
	}
	// Colours and matches are placed by column in the editor, whose document has no byte order mark.
	const sourceText = content === undefined ? undefined : splitByteOrderMark(content).body;
	const tokens = useHighlightedLines(sourceMode && sourceText !== undefined ? sourceText : "", language);
	const find = useFindInFile(
		{
			path,
			viewerRef,
			editorRef,
			content: sourceText,
			sourceMode,
			caretLine: caret.line,
			line,
			findQuery,
		},
	);
	// Upstream's find bar takes the go to line bar's place.
	if (find.bar !== null && goToLine !== null) setGoToLine(null);

	const openGoToLine = () =>
	{
		setGoToLine((bar) => (
		{
			focusRequest: (bar?.focusRequest ?? 0) + 1,
		}));
	};

	const closeGoToLine = (refocus: boolean) =>
	{
		setGoToLine(null);
		if (refocus) editorRef.current?.focus();
	};

	const editorMenu = (): SourceEditorMenuActions | undefined =>
		menuEditor === null
			? undefined
			:
				{
					selectedText: menuEditor.selectedText,
					history: editable
						?
							{
								depths: menuEditor.historyDepths,
								onUndo: () => editorRef.current?.undo(),
								onRedo: () => editorRef.current?.redo(),
							}
						: undefined,
					onSelectAll: () =>
					{
						editorRef.current?.selectAll();
						editorRef.current?.focus();
					},
					onGoToLine: openGoToLine,
					comment:
						comments.addComment === undefined || menuEditor.commentLines === null
							? undefined
							:
								{
									label: addCommentLabel(menuEditor.commentLines),
									onAdd: () =>
									{
										setCommentAfterClose(true);
									},
								},
				};

	// A viewer kept mounted behind another side panel tab leaves the shortcut to the shown pane.
	const behindTab = useContext(PanePagesContext)?.shown === false;
	useShortcut(
		"attach_selection",
		() =>
		{
			const attachment = selectionAttachment(viewerRef.current, path, cwd, content, editorRef.current);
			if (attachment === null) return false;
			onAttachContext?.(attachment);
			return true;
		},
		{
			disabled: onAttachContext === undefined || behindTab,
		},
	);

	const openSiblingLink = (event: MouseEvent<HTMLDivElement>) =>
	{
		if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
		const anchor = event.target instanceof Element ? event.target.closest("a") : null;
		const href = anchor?.getAttribute("href");
		if (onOpenFile === undefined || !href?.startsWith(`${SIBLING_MD_BASE}/`)) return;
		event.preventDefault();
		const slug = decodeURIComponent(href.slice(SIBLING_MD_BASE.length + 1).split("#")[0] ?? "");
		onOpenFile(
			`${directoryOf(path)}/${fromMdSlug(slug)}`,
			{
				pin: false,
			},
		);
	};

	const body = (): ReactNode =>
	{
		if (edit.editor !== null) return edit.editor;
		if (isImage) return <ImageView path={path} />;
		if (file.isPending) return <ViewerMessage title="Loading file" />;
		if (data === undefined)
		{
			return (
				<ViewerMessage
					title={isNotFound(file.error) ? "Couldn’t find this file" : "Can’t read this file"}
					detail={path}
					fileName={path}
				/>
			);
		}
		if (data.kind === "binary")
		{
			return (
				<ViewerMessage title="This file looks like binary data and can’t be previewed as text." fileName={path}>
					<CdsButton
						onClick={() =>
						{
							setForceText(true);
						}}
					>
						View as text anyway
					</CdsButton>
				</ViewerMessage>
			);
		}
		if (data.kind === "too-large")
		{
			return (
				<ViewerMessage
					title={`${data.type} · ${formatFileSize(data.size)}`}
					detail="It’s too large to preview here."
					fileName={path}
				>
					<CdsButton
						onClick={() =>
						{
							download(path);
						}}
					>
						Download
					</CdsButton>
				</ViewerMessage>
			);
		}
		if (data.content === "") return <ViewerMessage title="This file is empty." />;
		if (markdown && !showSource)
		{
			return (
				// oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- delegates clicks from the rendered links inside it, which are keyboard-reachable themselves
				<div className="p-4" onClick={openSiblingLink}>
					<div className="mx-auto max-w-[860px]">
						<DocumentDiagrams>
							{onOpenFile === undefined ? (
								<MarkdownArticle markdown={data.content} diagrams />
							) : (
								<LinkedMarkdown markdown={data.content} path={path} cwd={cwd} onOpenFile={onOpenFile} />
							)}
						</DocumentDiagrams>
					</div>
				</div>
			);
		}
		const tabSize = normalizeFileTabSize(settings.filesTabSize);
		const viewerHostProps =
		{
			dir: "ltr",
			style: VIEWER_HOST_STYLE,
			"data-file-viewer": "true",
			"data-find-query": findQuery,
		};
		// Upstream's EpitaxyCodeMirrorFile chain; the static Shiki viewer stands in while the editor chunk loads.
		return (
			<div
				className="epitaxy-diff epitaxy-file-rows min-h-0 flex-1 overflow-hidden"
				style={
				{
					"--diffs-tab-size": tabSize,
				}}
			>
				<Suspense
					fallback={
						<div className="relative h-full min-h-0 flex-1">
							<div {...viewerHostProps} className={VIEWER_HOST_CLASS}>
								<FileViewer
									file={data}
									wrap={settings.filesWordWrap}
									tabSize={tabSize}
									line={line}
									endLine={endLine}
									hashNavigation={hashNavigation}
								/>
							</div>
						</div>
					}
				>
					{/* Upstream mounts .cm-editor directly in [data-file-viewer], which contains its size and layout. */}
					<LazySourceEditor
						ref={editorRef}
						className={VIEWER_HOST_CLASS}
						hostProps={viewerHostProps}
						value={data.content}
						memoryKey={sourceEditorMemoryKey(sessionId, path)}
						readOnly={!editable}
						autoSave={editable && sourceSave.autoSave}
						onChange={sourceSave.onChange}
						onSave={sourceSave.onSave}
						onDiscard={sourceSave.discard}
						wordWrap={settings.filesWordWrap}
						indentGuides={settings.filesIndentGuides}
						colorChips={/\.(css|pcss|postcss|scss|less)$/i.test(path)}
						tabSize={tabSize}
						showWhitespace={settings.filesShowWhitespace}
						scrollPastEnd={settings.filesScrollPastEnd}
						tokens={tokens}
						language={language}
						line={line}
						endLine={endLine}
						scrollNonce={scrollNonce}
						comments={comments.slots}
						renderComment={comments.renderComment}
						commentRange={comments.activeRange}
						onAddComment={comments.addComment}
						linkOpener={linkOpener}
						hashNavigation={hashNavigation}
						findHighlight={find.findHighlight}
						onGoToLine={openGoToLine}
						onCaretChange={(caretLine, lines) =>
						{
							setCaret(
								{
									line: caretLine,
									lines,
								},
							);
						}}
					/>
				</Suspense>
			</div>
		);
	};

	const canToggleSource = markdown && content !== undefined;
	// Upstream's manual mode (autosave off, or a lossy file): Cancel and Save replace the header buttons while dirty.
	const manualDirty = editable && !sourceSave.autoSave && sourceSave.dirty;
	// Nothing at all, not an empty wrapper, when there are no buttons: the pane's separator hides on `peer-empty`.
	const buttons = (): ReactNode =>
	{
		if (manualDirty)
		{
			return (
				<>
					<CdsButton
						variant="ghost"
						disabled={sourceSave.saving}
						onMouseDown={(event) =>
						{
							event.preventDefault();
						}}
						onClick={sourceSave.discard}
					>
						Cancel
					</CdsButton>
					<CdsButton
						disabled={sourceSave.saving || sourceSave.error !== null}
						onMouseDown={(event) =>
						{
							event.preventDefault();
						}}
						onClick={sourceSave.save}
					>
						Save
					</CdsButton>
				</>
			);
		}
		if (edit.editing) return edit.toolbar;
		if (!isImage && content === undefined) return null;
		return (
			<>
				{edit.editButton}
				{canToggleSource && (
					<span data-file-view-switch="" className="contents">
						<SegmentedControl
							aria-label="File view mode"
							size="sm"
							iconOnly
							value={showSource ? "raw" : "normal"}
							onValueChange={(mode) =>
							{
								setShowSource(mode === "raw");
							}}
							options={FILE_VIEW_MODES}
						/>
					</span>
				)}
				<FileButtons path={path} readLoaded={readLoaded} />
			</>
		);
	};
	const showLossyNotice = lossy && sourceMode && !(sourceSave.dirty && sourceSave.error !== null);
	return (
		// oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- catches the editor and find shortcuts bubbling up from the focused pane content
		<div
			className="flex min-h-0 flex-1 flex-col"
			onKeyDown={(event) =>
			{
				edit.handleKeyDown(event);
				find.handlePaneKeyDown(event);
			}}
		>
			{headerSlots === undefined ? (
				<div className="flex h-8 shrink-0 items-center gap-1 px-3">
					<Breadcrumb path={displayPath(path, cwd)} />
					{buttons()}
				</div>
			) : (
				<>
					{headerSlots.lead !== null &&
						createPortal(
							<PathBreadcrumb
								path={path}
								shownPath={displayPath(path, cwd)}
								sessionId={sessionId}
								onOpenFile={onOpenFile}
								menuActions={
								{
									cwd,
									onAttachContext,
									onRevealInTree,
								}}
							/>,
							headerSlots.lead,
						)}
					{headerSlots.actions !== null && createPortal(buttons(), headerSlots.actions)}
				</>
			)}
			{showLossyNotice && (
				<div role="status" className="shrink-0 bg-alpha-2 px-md py-1.25 text-body text-primary">
					{sourceSave.autoSavePref
						? "This file isn’t valid UTF-8, so it’s saved only when you press Save. A save writes each \uFFFD to the file, and the original characters are lost."
						: "This file isn’t valid UTF-8. A save writes each \uFFFD to the file, and the original characters are lost."}
				</div>
			)}
			<div className="relative flex min-h-0 flex-1 flex-col">
				{edit.banner}
				{editable && sourceMode && sourceSave.dirty && sourceSave.error !== null && (
					<SaveErrorBanner
						error={sourceSave.error}
						busy={sourceSave.saving}
						inPaneHeaderLine={false}
						onDiscard={sourceSave.discard}
						onRetry={sourceSave.retry}
					/>
				)}
				{/* Outside the scroller, which find also searches. */}
				{!sourceMode && find.bar}
				<ContextMenu
					onOpenChange={(open) =>
					{
						if (open) setCommentAfterClose(false);
					}}
					onOpenChangeComplete={(open) =>
					{
						if (!open && commentAfterClose) editorRef.current?.addComment();
					}}
				>
					<ContextMenuTrigger
						render={<div ref={viewerRef} />}
						tabIndex={-1}
						{...(sourceMode
							?
								{
									role: "group",
								}
							:
								{
									"data-file-viewer": "true",
									"data-find-query": findQuery,
								})}
						className={`min-h-0 flex-1 outline-none select-text ${sourceMode ? "flex flex-col" : `overflow-auto ${BOX_ROOM_SCROLL_CLASS}`}`}
						onPointerDownCapture={comments.clearHighlight}
						onContextMenu={() =>
						{
							const editor = editorRef.current;
							setMenuEditor(
								editor === null
									? null
									:
										{
											selectedText: editor.selectedText(),
											historyDepths: editor.historyDepths(),
											commentLines: editor.commentLines(),
										},
							);
							setMenuSelection(selectionAttachment(viewerRef.current, path, cwd, content, editor));
						}}
					>
						{/* Upstream inserts the bar directly above .epitaxy-diff inside the [tabindex=-1] column. */}
						{sourceMode && find.bar}
						{sourceMode && goToLine !== null && (
							<GoToLineBar
								caret={caret}
								focusRequest={goToLine.focusRequest}
								onGo={(target, column) =>
								{
									editorRef.current?.goTo(target, column);
									setGoToLine(null);
								}}
								onClose={closeGoToLine}
							/>
						)}
						{body()}
					</ContextMenuTrigger>
					<MenuContent
						popupProps={SUPPRESS_NATIVE_MENU_POPUP_PROPS}
						finalFocus={commentAfterClose ? false : undefined}
					>
						<ViewerMenuItems
							path={path}
							cwd={cwd}
							readLoaded={readLoaded}
							line={line ?? 1}
							attachment={
								menuSelection ??
								{
									kind: "file",
									path: mentionPath(path, cwd),
								}
							}
							onAttachContext={onAttachContext}
							attachShortcut={attachKeys.keys}
							editor={editorMenu()}
						/>
					</MenuContent>
				</ContextMenu>
			</div>
		</div>
	);
}
