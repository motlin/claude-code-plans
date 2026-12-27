import {getSingularPatch} from "@pierre/diffs";
import type {SelectedLineRange} from "@pierre/diffs";
import {Virtualizer} from "@pierre/diffs/react";
import {useQueries, useQuery, useQueryClient} from "@tanstack/react-query";
import {ArrowRight, ChevronDown, List, Loader2, TriangleAlert} from "lucide-react";
import
{
	type ReactNode,
	type RefObject,
	useCallback,
	useContext,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";

import {useDiffAutoRefresh} from "../../hooks/use-diff-auto-refresh";
import {useDiffFetchScheduler} from "../../hooks/use-diff-fetch-scheduler";
import {useInView} from "../../hooks/use-in-view";
import {useShortcut, useShortcutKeys} from "../../hooks/use-shortcut";
import {replaceReviewFindings, reviewQueryOptions} from "../../lib/api/reviews";
import
{
	type SessionDiffFile,
	type SessionDiffResponse,
	type SessionDiffScopesResponse,
	fetchSessionDiffFile,
	fetchSessionDiffFileLines,
	formatDiffScope,
	parseDiffScope,
	refreshSessionDiff,
	resolveAbsoluteDiffPath,
	sessionDiffFileLinesQueryOptions,
	sessionDiffFileQueryOptions,
	sessionDiffQueryOptions,
	sessionDiffScopesQueryOptions,
} from "../../lib/api/session-diff";
import
{
	CHANGES_REVIEW_REQUEST_EVENT,
	findingAfterDismiss,
	formatApplyFindingsPrompt,
	formatFixFindingPrompt,
	loadChangesReview,
	scrollToFinding,
	scrollToFirstOpenFinding,
	transcriptReviewFindings,
} from "../../lib/changes-review";
import {CHANGES_SCOPE_REQUEST_EVENT} from "../../lib/changes-scope-request";
import {codeRowLeadingPx} from "../../lib/code-themes";
import type {FetchSchedulerView} from "../../lib/diff-fetch-scheduler";
import {type DiffLineAnchor, startScrollToLine} from "../../lib/diff-scroll-to-line";
import
{
	clearDiffScrollTarget,
	resolveFuzzyDiffPath,
	scrollToDiffLine,
	useDiffScrollTarget,
} from "../../lib/diff-scroll-target";
import {writeClipboardText} from "../../lib/clipboard";
import {attachContext, requestComposerInsert} from "../../lib/context-attach";
import {canMentionPath} from "../../lib/file-mentions";
import {requestFileOpen} from "../../lib/file-open-requests";
import {imageContentType} from "../../lib/file-preview";
import
{
	type DiffFileMark,
	type DiffMarkScope,
	canMarkPatch,
	fileMarkStatus,
	notifyPatchChanges,
	patchFingerprint,
	subscribeMarkChanges,
} from "../../lib/diff-file-marks";
import {asRecord} from "../../lib/narrow";
import {SUPPRESS_NATIVE_MENU_POPUP_PROPS} from "../../lib/native-context-menu";
import {olderCommitsNote} from "../../lib/older-commits";
import {changesTileId, type DiffTileId, loadChangesScope, saveChangesScope} from "../../lib/pane-layout";
import type {GhStatus} from "../../lib/pr-status";
import {changesPaneTitle} from "./changes-pane-title";
import {RepoTileContext} from "./repo-tile-context";
import type {ReviewFindingStatus} from "../../lib/report-findings";
import type {ReviewFinding} from "../../lib/review-diff";
import
{
	currentReviewFinding,
	hideReviewFindings,
	setCurrentReviewFinding,
	useReviewFindingsHidden,
} from "../../lib/review-finding-cursor";
import
{
	clearReviewFindings,
	dismissReviewFinding,
	markReviewFindingsFixing,
	reopenReviewFindings,
	resolveReviewFindingPaths,
	useReviewFindingsState,
} from "../../lib/review-findings-store";
import {CoachMark} from "../coach-mark";
import {useEventStreamStatus} from "../../hooks/use-claude-events";
import {useCoachMarkSeen} from "../../hooks/use-coach-mark-seen";
import {OpenInSubmenu, ShowInFinderItem} from "../files/file-actions-menu";
import {FileColumnPositionSubmenu} from "../files/file-column-position-menu";
import {useFileColumnOnRight} from "../files/file-column-side";
import {mentionPath} from "../files/mention-path";
import {FileTypeIconSetContext, useActiveFileTypeIconSet} from "../file-type-icon-set-context";
import {PANE_HEADER_ICON_BUTTON_CLASS} from "../panes/pane-classes";
import {PANE_BUTTON_TITLE_ROW_CLASS, PaneHeaderRow} from "../panes/pane-header-row";
import {usePaneFilePublisher} from "../panes/pane-host-context";
import {PanePagesContext} from "../panes/pane-pages-context";
import type {PaneChrome} from "../panes/pane-registry";
import {type Settings, useSettings} from "../settings-context";
import
{
	Menu,
	MenuCheckboxItem,
	MenuContent,
	MenuItem,
	MenuRadioGroup,
	MenuRadioItem,
	MenuSeparator,
	MenuSub,
	MenuSubContent,
	MenuSubTrigger,
	MenuTrigger,
} from "../ui/menu";
import {useToast} from "../toast-context";
import {CdsButton} from "../ui/button";
import {Icon} from "../ui/icon";
import {Tooltip} from "../ui/tooltip";
import {ChangedFilesSidebar} from "./changes-file-tree";
import {useChangesImageDialog} from "./use-changes-image-dialog";
import {SessionRespondingContext} from "../session-responding-context";
import {TurnUndoSendContext} from "../turn-undo-send-context";
import {ChangesFindingsBar} from "./changes-findings-bar";
import
{
	clearDiffCommentHighlight,
	type DiffCommentTarget,
	activeDiffCommentRange,
	isInDiffOf,
	openDiffCommentDraft,
	useDiffCommentEditing,
	useDiffComments,
} from "../../lib/diff-comments";
import {detectLanguage} from "../../lib/code-language";
import {diffCopyText, diffHostOf, isEditableDeep, selectionRangeIn, shownDiffRows} from "../../lib/diff-copy";
import {DiffContextMenu} from "./diff-context-menu";
import {useDiffOccurrenceHighlight} from "./diff-occurrence-highlight";
import {useCodeThemeSelectionMatch} from "../../hooks/use-code-theme-background";
import {DiffFile, type DiffFileAnnotation, DiffFileHeader, DiffFileMenuHost, type DiffLineRange} from "./diff-file";
import type {DiffFileFacts} from "./diff-file-notes";
import {DiffFileMenuItems, type WholeFileState} from "./diff-file-menu";
import {type FileSides, commentsNeedWholeFile, lineInHunks, wholeFileState} from "./diff-file-lines";
import {type LineAnchor, findLineAnchor, restoreLineAnchor, stickyHeaderOffset} from "./diff-line-anchor";
import {diffFileMenuButtonShown} from "./diff-file-menu-gate";
import {DiffMarksContext, type DiffMarksContextValue, useDiffFileMark} from "./diff-marks-context";
import {GoToFile} from "./go-to-file";
import {commentAnnotations, diffLineRanges, diffSideSnippet, findingAnnotations} from "./diff-annotations";
import {isLargeDiff} from "./large-diff";
import {ChangesHeaderPrChip} from "./changes-header-pr-chip";
import {type LargeDiffNote, LargeDiffNoteText, ListNoteBadges} from "./list-note-badges";
import {type PullRequestSummary, pullRequestSummary} from "../branch-strip-model";
import {sessionDetailQueryOptions} from "../../lib/api/sessions";
import {isTextCut} from "../../lib/text-cut";

/** Upstream's `splitMinWidth`: the diff column renders side by side only when at least this wide. */
const SIDE_BY_SIDE_MIN_WIDTH = 560;
/** The file list's 160px minimum beside a 160px minimum diff body. */
const FILE_LIST_FIT_MIN_WIDTH = 320;
export const DIFF_FILE_LIST_COACH_MARK_KEY = "ccb.coachmark.diffFileList";

const TOO_LARGE_TO_EXPAND = "This diff is too large to expand at once. Select a file to expand it.";

type ScopeLabel =
	|
	  {
			kind: "range";
			base: string;
			head: string;
	  }
	|
	  {
			kind: "text";
			text: string;
	  };

type SessionDiffCommit = Extract<
	SessionDiffScopesResponse,
	{
		kind: "git";
	}
>["commits"][number];

const BRANCH_SCOPE = "branch";
const UNCOMMITTED_SCOPE = "uncommitted";
const NO_FINDINGS: readonly ReviewFinding[] = [];
const NO_STATUSES: Readonly<Record<string, ReviewFindingStatus>> = {};

/** A fix outcome settled the finding: it stays on the findings bar though no longer open. */
function isSettledStatus(status: ReviewFindingStatus | undefined): boolean
{
	return status === "addressed" || status === "unchanged";
}
const NO_FILES: readonly SessionDiffFile[] = [];
const noop = (): void =>
{
};
const NO_MESSAGE = "(no message)";

function commitShaOf(scope: string): string | null
{
	const parsed = parseDiffScope(scope);
	return parsed?.kind === "commit" ? parsed.sha : null;
}

function commitScope(sha: string): string
{
	return formatDiffScope(
		{
			kind: "commit",
			sha,
		},
	);
}

function commitMatches(commit: SessionDiffCommit, sha: string): boolean
{
	return commit.sha.startsWith(sha) || sha.startsWith(commit.sha);
}

/** The diff scope to name, or null when it isn't known yet or there is no repository to choose a scope in. */
function scopeLabelOf(
	scope: string,
	diff: SessionDiffResponse | undefined,
	scopes: SessionDiffScopesResponse | undefined,
): ScopeLabel | null
{
	if (scopes?.kind === "no-git") return null;
	if (scope === "session" || (diff?.source === "session-edits" && scopes?.kind === "git"))
	{
		return {
			kind: "text",
			text: "Session edits",
		};
	}
	if (scopes?.kind !== "git") return null;
	if (scope === "uncommitted")
		return {
			kind: "text",
			text: "Uncommitted changes",
		};
	const sha = commitShaOf(scope);
	if (sha !== null)
	{
		const commit = scopes.commits.find((candidate) => commitMatches(candidate, sha));
		return {
			kind: "text",
			text: commit ? commit.subject || commit.shortSha : sha.slice(0, 7),
		};
	}
	return {
		kind: "range",
		base: scopes.base,
		head: scopes.head ?? "working tree",
	};
}

function scopeLabelText(label: ScopeLabel): string
{
	return label.kind === "range" ? `${label.base} → ${label.head}` : label.text;
}

function commitMatchesSearch(commit: SessionDiffCommit, search: string): boolean
{
	const needle = search.trim().toLowerCase();
	if (needle === "") return true;
	return commit.subject.toLowerCase().includes(needle) || commit.sha.startsWith(needle);
}

function CommitsSubmenu({
	commits,
	totalCommits,
	selectedSha,
	onSelectScope,
}: {
	commits: readonly SessionDiffCommit[];
	totalCommits: number;
	selectedSha: string | null;
	onSelectScope: (scope: string) => void;
})
{
	const [search, setSearch] = useState("");
	const shown = commits.filter((commit) => commitMatchesSearch(commit, search));
	const olderNote = olderCommitsNote(totalCommits, commits.length);
	const selected = commits.find((commit) => selectedSha !== null && commitMatches(commit, selectedSha));
	return (
		<MenuSub>
			<MenuSubTrigger value={<span className="tabular-nums">{totalCommits}</span>}>Commits</MenuSubTrigger>
			<MenuSubContent>
				<div className="px-1 pb-1">
					<input
						type="text"
						aria-label="Search commits"
						placeholder="Search commits"
						value={search}
						onChange={(event) =>
						{
							setSearch(event.target.value);
						}}
						onKeyDown={(event) =>
						{
							if (event.key !== "Escape" && event.key !== "ArrowDown" && event.key !== "ArrowUp")
							{
								event.stopPropagation();
							}
						}}
						className="h-7 w-full min-w-[200px] rounded-r6 border border-border bg-transparent px-2 text-body text-primary outline-none placeholder:text-ink-muted focus:border-accent-100"
					/>
				</div>
				{shown.length === 0 ? (
					<p className="px-2.5 py-1.5 text-body text-ink-muted">No commits match</p>
				) : (
					<MenuRadioGroup
						value={selected?.sha ?? ""}
						onValueChange={(sha: unknown) =>
						{
							if (typeof sha === "string") onSelectScope(commitScope(sha));
						}}
					>
						{shown.map((commit) => (
							<MenuRadioItem key={commit.sha} value={commit.sha} closeOnClick>
								<span className="flex min-w-0 items-center justify-between gap-3">
									<span className="min-w-0 truncate">{commit.subject || NO_MESSAGE}</span>
									<span className="shrink-0 font-mono text-footnote text-ink-muted">
										{commit.shortSha}
									</span>
								</span>
							</MenuRadioItem>
						))}
					</MenuRadioGroup>
				)}
				{olderNote !== null && <MenuItem disabled>{olderNote}</MenuItem>}
			</MenuSubContent>
		</MenuSub>
	);
}

/** Upstream `XC`: some truncate span of the scope label is cut, so its tooltip may show the full label. */
function scopeLabelCut(anchor: HTMLElement): boolean
{
	return [...anchor.querySelectorAll<HTMLElement>("[data-scope-label-part]")].some(isTextCut);
}

function ScopeButton({
	label,
	scope,
	scopes,
	onSelectScope,
	afterBadge = false,
}: {
	label: ScopeLabel;
	scope: string;
	scopes: SessionDiffScopesResponse | undefined;
	onSelectScope: (scope: string) => void;
	/** A list note badge follows: the label gives way first, down to min(8rem, 40%) (upstream `YC`). */
	afterBadge?: boolean;
})
{
	const fit = afterBadge ? "shrink-[99999] min-w-[min(8rem,40%)] max-sm:shrink max-sm:min-w-0" : "shrink min-w-0";
	const [menuOpen, setMenuOpen] = useState(false);
	const git = scopes?.kind === "git" ? scopes : null;
	const commitSha = commitShaOf(scope);
	const radioValue = commitSha === null ? scope : "commit";
	return (
		<Menu open={menuOpen} onOpenChange={setMenuOpen}>
			<MenuTrigger
				aria-label={`Diff scope: ${scopeLabelText(label)}`}
				data-cds-ghost=""
				data-diff-scope-label=""
				className={`flex h-control ${fit} cursor-pointer items-center rounded-[var(--upstream-radius)] px-2 text-body text-secondary transition-colors hover:bg-fill-ghost-hover hover:text-primary`}
			>
				{/* Upstream `$C`: the full label, only while truncated, and never over the open menu. */}
				<Tooltip content={scopeLabelText(label)} openWhen={scopeLabelCut} closed={menuOpen} className="min-w-0">
					<span className="inline-flex min-w-0 items-center gap-1">
						{label.kind === "range" ? (
							<span className="grid min-w-0 grid-cols-[minmax(0,max-content)_auto_minmax(0,max-content)] items-center gap-1">
								<span data-scope-label-part="" className="min-w-0 truncate">
									{label.base}
								</span>
								<ArrowRight role="img" aria-label="to" className="size-3 text-ink-muted" />
								<span data-scope-label-part="" className="min-w-0 truncate">
									{label.head}
								</span>
							</span>
						) : (
							<span data-scope-label-part="" className="min-w-0 truncate">
								{label.text}
							</span>
						)}
						<ChevronDown aria-hidden="true" className="size-3 shrink-0 opacity-60" />
					</span>
				</Tooltip>
			</MenuTrigger>
			<MenuContent popupProps={SUPPRESS_NATIVE_MENU_POPUP_PROPS}>
				<MenuRadioGroup
					value={git === null ? "session" : radioValue}
					onValueChange={(value: unknown) =>
					{
						if (typeof value === "string") onSelectScope(value);
					}}
				>
					{git && (
						<MenuRadioItem value={BRANCH_SCOPE} closeOnClick>
							<span className="flex min-w-0 items-center justify-between gap-3">
								<span>All changes</span>
								<span className="max-w-[160px] shrink-0 truncate text-footnote text-ink-muted">
									vs {git.base}
								</span>
							</span>
						</MenuRadioItem>
					)}
					{git?.uncommittedAvailable && (
						<MenuRadioItem value="uncommitted" closeOnClick>
							Uncommitted changes
						</MenuRadioItem>
					)}
					<MenuRadioItem value="session" closeOnClick>
						Session edits
					</MenuRadioItem>
				</MenuRadioGroup>
				{git && git.commits.length > 0 && (
					<>
						<MenuSeparator />
						<CommitsSubmenu
							commits={git.commits}
							totalCommits={git.totalCommits}
							selectedSha={commitSha}
							onSelectScope={onSelectScope}
						/>
					</>
				)}
			</MenuContent>
		</Menu>
	);
}

type DiffPrefKey =
	| "diffShowTree"
	| "diffGroupByFolder"
	| "diffGroupByKind"
	| "diffWordWrap"
	| "diffWordDiff"
	| "diffHideWhitespace";

function PrefCheckboxItem({
	prefKey,
	shortcut,
	children,
}: {
	prefKey: DiffPrefKey;
	shortcut?: string;
	children: ReactNode;
})
{
	const {settings, setSetting} = useSettings();
	return (
		<MenuCheckboxItem
			checked={settings[prefKey]}
			onCheckedChange={(checked) =>
			{
				setSetting(prefKey, checked);
			}}
			{...(shortcut === undefined
				? {}
				:
					{
						shortcut,
					})}
		>
			{children}
		</MenuCheckboxItem>
	);
}

/**
 * Upstream's Changes settings ⋯ menu. Checkbox items keep the menu open and
 * persist through app settings; an empty diff offers only Refresh.
 */
function SettingsMenu({
	hasFiles,
	large,
	canFitSplit,
	onCollapseAll,
	onExpandAll,
	onRefresh,
}: {
	hasFiles: boolean;
	large: boolean;
	/** Whether the diff column fits a split diff; upstream hints the checked row when it doesn't. */
	canFitSplit: boolean;
	onCollapseAll: () => void;
	onExpandAll: () => void;
	onRefresh: () => void;
})
{
	const {settings, setSetting} = useSettings();
	const showFilesKeys = useShortcutKeys("toggle_changes_file_list");
	return (
		<Menu>
			<MenuTrigger aria-label="Changes settings" className={PANE_HEADER_ICON_BUTTON_CLASS}>
				<Icon name="DotsVertical" size="sm" />
			</MenuTrigger>
			<MenuContent align="end" popupProps={SUPPRESS_NATIVE_MENU_POPUP_PROPS}>
				{hasFiles && (
					<>
						<PrefCheckboxItem prefKey="diffShowTree" shortcut={showFilesKeys.keys}>
							Show files
						</PrefCheckboxItem>
						<FileColumnPositionSubmenu label="File list position" />
						<PrefCheckboxItem prefKey="diffGroupByFolder">Group files by folder</PrefCheckboxItem>
						<PrefCheckboxItem prefKey="diffGroupByKind">
							Separate test, build, and generated files
						</PrefCheckboxItem>
						<MenuSeparator />
						<MenuItem onSelect={onCollapseAll}>Collapse all files</MenuItem>
						{large ? (
							<MenuItem disabled disabledReason={TOO_LARGE_TO_EXPAND}>
								Expand all files
							</MenuItem>
						) : (
							<MenuItem onSelect={onExpandAll}>Expand all files</MenuItem>
						)}
						<MenuSeparator />
						{/* Upstream `M`: offered at every width; checked but too narrow, it says why the diff stays unified. */}
						<MenuCheckboxItem
							checked={settings.diffStyle === "split"}
							onCheckedChange={(checked) =>
							{
								setSetting("diffStyle", checked ? "split" : "unified");
							}}
							hint={settings.diffStyle === "split" && !canFitSplit ? "Needs a wider pane" : undefined}
						>
							Side by side
						</MenuCheckboxItem>
						<PrefCheckboxItem prefKey="diffWordWrap">Word wrap</PrefCheckboxItem>
						<PrefCheckboxItem prefKey="diffWordDiff">Highlight changed words</PrefCheckboxItem>
						<PrefCheckboxItem prefKey="diffHideWhitespace">Hide whitespace changes</PrefCheckboxItem>
						<MenuSeparator />
					</>
				)}
				<MenuItem onSelect={onRefresh}>Refresh</MenuItem>
			</MenuContent>
		</Menu>
	);
}

/** The element's content width, tracked with a ResizeObserver (0 until first measured). */
function useElementWidth(ref: RefObject<HTMLElement | null>): number
{
	const [width, setWidth] = useState(0);
	useEffect(() =>
	{
		const element = ref.current;
		if (element === null || typeof ResizeObserver === "undefined") return undefined;
		const observer = new ResizeObserver((entries) =>
		{
			const entry = entries[entries.length - 1];
			if (entry) setWidth(entry.contentRect.width);
		});
		observer.observe(element);
		return () =>
		{
			observer.disconnect();
		};
	}, [ref]);
	return width;
}

/**
 * Upstream c44d00c7f's split fit: whether the element's border box is at least `SIDE_BY_SIDE_MIN_WIDTH` wide,
 * measured only while `enabled`. It starts true and holds its last answer while the element measures 0 wide.
 */
function useSplitFit(ref: RefObject<HTMLElement | null>, enabled: boolean): boolean
{
	const [fits, setFits] = useState(true);
	useEffect(() =>
	{
		const element = ref.current;
		if (!enabled || element === null || typeof ResizeObserver === "undefined") return undefined;
		const observer = new ResizeObserver((entries) =>
		{
			const entry = entries[entries.length - 1];
			if (!entry) return;
			const width = entry.borderBoxSize[0]?.inlineSize ?? entry.contentRect.width;
			if (width > 0) setFits(width >= SIDE_BY_SIDE_MIN_WIDTH);
		});
		observer.observe(
			element,
			{
				box: "border-box",
			},
		);
		return () =>
		{
			observer.disconnect();
		};
	}, [ref, enabled]);
	return fits;
}

/** How each file of the diff renders, from the Changes settings menu. */
interface DiffViewOptions
{
	diffStyle: Settings["diffStyle"];
	wordWrap: boolean;
	wordDiff: boolean;
}

function ShowFilesToggle({
	ref,
	pressed,
	onToggle,
}: {
	ref?: (element: HTMLButtonElement | null) => void;
	pressed: boolean;
	onToggle: () => void;
})
{
	const keys = useShortcutKeys("toggle_changes_file_list");
	const label = pressed ? "Hide files" : "Show files";
	return (
		<Tooltip content={label} shortcut={keys.keys}>
			<CdsButton
				ref={ref}
				variant="ghost"
				iconOnly
				icon={<List aria-hidden="true" className="size-4" />}
				pressed={pressed}
				pressedVariant="selected"
				aria-label={label}
				aria-keyshortcuts={keys.ariaKeyShortcuts}
				onClick={onToggle}
			/>
		</Tooltip>
	);
}

export interface DiffFetchContext
{
	sessionId: string;
	scope: string;
	hideWhitespace?: boolean;
	repo?: string | undefined;
	/** Limits and orders the per-file fetches (upstream's `fetchScheduler`). */
	scheduler: FetchSchedulerView;
}

/** Upstream `Ca`'s `contentHash`: identifies a file's change without its patch. */
function fileContentKey(file: SessionDiffFile): string
{
	return `${file.status}:${file.additions}:${file.deletions}:${file.oldPath ?? ""}`;
}

/** Upstream `Ss`: what the scheduler knows a file by, for its patch and its lines alike. */
function fetchKey(file: SessionDiffFile): string
{
	return `${file.path}\0${fileContentKey(file)}`;
}

/** One file's lazy full-file context (upstream CodeView's `loadDiffFiles` and per-item `expandUnchanged`). */
interface WholeFileProps
{
	/** Reads both sides of the file for this patch; undefined when the diff has no checkout to read. */
	loadFileSides: ((patch: string) => Promise<FileSides>) | undefined;
	onLoaderGaveUp: (reason: string) => void;
	expandUnchanged: boolean;
	onRendered: () => void;
	/** Whether the file menu offers Show whole file, which also shows the header's More button. */
	offered: boolean;
	/** Hands a lazily fetched patch to the pane, which decides comment locks and hidden-line jumps from it. */
	onPatch: (patch: string) => void;
}

const HUNK_LINE = /^@@/m;

/**
 * The header notes a file's list entry and patch imply. Upstream `Ji`: a parsed patch with no hunks despite non-zero
 * counts is too large to show; a whitespace-only file never is (its folded patch is null upstream).
 */
function fileFacts(file: SessionDiffFile, patch: string | null): DiffFileFacts
{
	const whitespaceOnly = file.whitespaceOnly === true;
	const tooLarge =
		!file.binary &&
		!whitespaceOnly &&
		patch !== null &&
		!HUNK_LINE.test(patch) &&
		file.additions + file.deletions > 0;
	return {
		status: file.status,
		binary: file.binary,
		tooLarge,
		whitespaceOnly,
		modeChange: file.modeChange,
	};
}

/** Upstream `of`'s `hasBody`: binary, whitespace-only, mode-only and too-large files have nothing to expand. */
function isBodyless(file: SessionDiffFile, patch: string | null): boolean
{
	return file.binary || file.whitespaceOnly === true || (patch !== null && !HUNK_LINE.test(patch));
}

/** Opens changed images in the Before/After dialog. */
interface ImageViewer
{
	viewImage: (file: SessionDiffFile) => void;
	/** The diff is refetching, so an image opened now could be out of date. */
	stale: boolean;
}

/** Upstream `nl`: only an image file with no diff body offers View image. */
function viewImageProps(file: SessionDiffFile, patch: string | null, images: ImageViewer | undefined)
{
	if (images === undefined || !isBodyless(file, patch) || imageContentType(file.path) === null) return {};
	return {
		onViewImage: () =>
		{
			images.viewImage(file);
		},
		imageStale: images.stale,
	};
}

function wholeFileDiffProps(whole: WholeFileProps, patch: string)
{
	const load = whole.loadFileSides;
	return {
		loadFileSides: load === undefined ? undefined : async () => load(patch),
		onLoaderGaveUp: whole.onLoaderGaveUp,
		expandUnchanged: whole.expandUnchanged,
		onRendered: whole.onRendered,
	};
}

/**
 * Upstream's `[data-diff-file-path]` file root, which the scroll-to-line loop measures. While the file is expanded and
 * within 200px of view (upstream `Tp`), the scheduler may start its fetches.
 */
function DiffFileRoot({
	path,
	scheduler,
	fileKey,
	collapsed,
	onPointerDownCapture,
	children,
}: {
	path: string;
	scheduler: FetchSchedulerView | undefined;
	fileKey: string;
	collapsed: boolean;
	onPointerDownCapture: (() => void) | undefined;
	children: ReactNode;
})
{
	const rootRef = useRef<HTMLDivElement>(null);
	const inView = useInView(
		rootRef,
		{
			rootMargin: "200px",
		},
	);
	const visible = inView && !collapsed;
	useEffect(() =>
	{
		if (!visible || scheduler === undefined) return undefined;
		scheduler.setVisible(fileKey, true);
		return () =>
		{
			scheduler.setVisible(fileKey, false);
		};
	}, [scheduler, fileKey, visible]);
	return (
		<div ref={rootRef} data-diff-file-path={path} onPointerDownCapture={onPointerDownCapture}>
			{children}
		</div>
	);
}

function LazyDiffFile({
	file,
	fetchContext,
	view,
	collapsed,
	onCollapsedChange,
	onOpenFile,
	onOpenFileAtLine,
	headerMenu,
	mark,
	annotations,
	onRequestChanges,
	selectedLines,
	whole,
	images,
}: {
	file: SessionDiffFile;
	fetchContext: DiffFetchContext;
	view: DiffViewOptions;
	collapsed: boolean;
	onCollapsedChange: (collapsed: boolean) => void;
	onOpenFile: (() => void) | undefined;
	onOpenFileAtLine: ((line: number) => void) | undefined;
	headerMenu: ReactNode;
	mark: DiffFileMark | undefined;
	annotations: readonly DiffFileAnnotation[] | undefined;
	onRequestChanges: ((target: DiffLineRange) => void) | undefined;
	selectedLines: SelectedLineRange | null;
	whole: WholeFileProps;
	images: ImageViewer | undefined;
})
{
	const {sessionId, scope, hideWhitespace = false, repo, scheduler} = fetchContext;
	const query = useQuery(
		{
			...sessionDiffFileQueryOptions(
				sessionId,
				scope,
				file.path,
				{
					hideWhitespace,
					repo,
					contentKey: fileContentKey(file),
				},
			),
			// The scheduler holds the fetch until the file is near view or asked for.
			queryFn: async ({signal}) =>
				scheduler.schedule(
					{
						fileKey: fetchKey(file),
						kind: "patch",
						signal,
					},
					async () => fetchSessionDiffFile(sessionId, scope, file.path, hideWhitespace, repo),
				),
			enabled: !collapsed,
		},
	);
	const patch = query.data?.file.patch;
	// Upstream `od`: a changed file's previous patch is drawn while the new one loads, but nothing is decided or read from it.
	const stale = query.isPlaceholderData;
	const {onPatch} = whole;
	useEffect(() =>
	{
		if (patch && !stale) onPatch(patch);
	}, [patch, stale, onPatch]);
	const menuButton = diffFileMenuButtonShown(
		{
			path: file.path,
			mark,
			wholeFileOffered: whole.offered,
		},
	);
	const fetched = patch ?? null;
	if (fetched !== null && isBodyless(file, fetched))
	{
		return (
			<DiffFileHeader
				path={file.path}
				prevPath={file.oldPath}
				additions={file.additions}
				deletions={file.deletions}
				collapsed
				disabled
				onToggle={noop}
				onOpenFile={onOpenFile}
				menu={headerMenu}
				showMenuButton={menuButton}
				mark={mark}
				{...fileFacts(file, fetched)}
				{...viewImageProps(file, fetched, images)}
			/>
		);
	}
	if (!collapsed && patch)
	{
		return (
			<DiffFile
				patch={patch}
				facts={fileFacts(file, patch)}
				{...wholeFileDiffProps(
					stale
						?
							{
								...whole,
								loadFileSides: undefined,
							}
						: whole,
					patch,
				)}
				{...view}
				collapsed={collapsed}
				onCollapsedChange={onCollapsedChange}
				{...(onOpenFile
					?
						{
							onOpenFile,
						}
					: {})}
				onOpenFileAtLine={onOpenFileAtLine}
				headerMenu={headerMenu}
				headerMenuButton={menuButton}
				mark={mark}
				{...(annotations
					?
						{
							annotations,
						}
					: {})}
				{...(onRequestChanges
					?
						{
							onRequestChanges,
						}
					: {})}
				selectedLines={selectedLines}
			/>
		);
	}
	// Upstream `Pd`: a file waiting on its patch, or whose fetch failed, keeps a live header and draws no body.
	// Its place is the header alone, too: `Pd` has no hunks, so upstream's list estimates 32px whatever the line count.
	return (
		<DiffFileHeader
			path={file.path}
			prevPath={file.oldPath}
			additions={file.additions}
			deletions={file.deletions}
			collapsed={collapsed}
			onToggle={() =>
			{
				onCollapsedChange(!collapsed);
			}}
			onOpenFile={onOpenFile}
			menu={headerMenu}
			showMenuButton={menuButton}
			mark={mark}
			{...fileFacts(file, null)}
		/>
	);
}

function ChangesFile({
	file,
	view,
	collapsed,
	onCollapsedChange,
	onOpenFile,
	onOpenFileAtLine,
	headerMenu,
	fetchContext,
	annotations,
	onRequestChanges,
	selectedLines,
	whole,
	images,
}: {
	file: SessionDiffFile;
	view: DiffViewOptions;
	collapsed: boolean;
	onCollapsedChange: (collapsed: boolean) => void;
	onOpenFile: (() => void) | undefined;
	onOpenFileAtLine: ((line: number) => void) | undefined;
	headerMenu: ReactNode;
	fetchContext: DiffFetchContext | undefined;
	annotations: readonly DiffFileAnnotation[] | undefined;
	onRequestChanges: ((target: DiffLineRange) => void) | undefined;
	selectedLines: SelectedLineRange | null;
	whole: WholeFileProps;
	images: ImageViewer | undefined;
})
{
	const mark = useDiffFileMark(file.path);
	const menuButton = diffFileMenuButtonShown(
		{
			path: file.path,
			mark,
			wholeFileOffered: whole.offered,
		},
	);
	if (file.patch !== null && !isBodyless(file, file.patch))
	{
		return (
			<DiffFile
				patch={file.patch}
				facts={fileFacts(file, file.patch)}
				{...wholeFileDiffProps(whole, file.patch)}
				{...view}
				collapsed={collapsed}
				onCollapsedChange={onCollapsedChange}
				{...(onOpenFile
					?
						{
							onOpenFile,
						}
					: {})}
				onOpenFileAtLine={onOpenFileAtLine}
				headerMenu={headerMenu}
				headerMenuButton={menuButton}
				mark={mark}
				{...(annotations
					?
						{
							annotations,
						}
					: {})}
				{...(onRequestChanges
					?
						{
							onRequestChanges,
						}
					: {})}
				selectedLines={selectedLines}
			/>
		);
	}
	if (file.patch === null && !isBodyless(file, null) && fetchContext !== undefined)
	{
		return (
			<LazyDiffFile
				file={file}
				fetchContext={fetchContext}
				view={view}
				collapsed={collapsed}
				onCollapsedChange={onCollapsedChange}
				onOpenFile={onOpenFile}
				onOpenFileAtLine={onOpenFileAtLine}
				headerMenu={headerMenu}
				mark={mark}
				annotations={annotations}
				onRequestChanges={onRequestChanges}
				selectedLines={selectedLines}
				whole={whole}
				images={images}
			/>
		);
	}
	return (
		<DiffFileHeader
			path={file.path}
			prevPath={file.oldPath}
			additions={file.additions}
			deletions={file.deletions}
			collapsed
			disabled
			onToggle={noop}
			onOpenFile={onOpenFile}
			menu={headerMenu}
			showMenuButton={menuButton}
			mark={mark}
			{...fileFacts(file, file.patch)}
			{...viewImageProps(file, file.patch, images)}
		/>
	);
}

/** A Changes file's menu (upstream `oc` with the session's attach and the desktop `renderFileMenuItems`). */
function ChangesFileMenu({
	sessionId,
	cwd,
	path,
	absolutePath,
	cannotOpen,
	onOpenFile,
	openFileShortcut,
	isDirectory = false,
	wholeFile,
	unreadReason,
	onShowWholeFile,
}: {
	sessionId: string;
	cwd: string | undefined;
	path: string;
	absolutePath: string;
	cannotOpen: boolean;
	onOpenFile: (() => void) | undefined;
	openFileShortcut?: string;
	isDirectory?: boolean;
	wholeFile?: WholeFileState | undefined;
	unreadReason?: string | undefined;
	onShowWholeFile?: ((path: string, show: boolean) => void) | undefined;
})
{
	const toast = useToast();
	const mark = useDiffFileMark(isDirectory ? undefined : path);
	const mention = `${mentionPath(absolutePath, cwd)}${isDirectory ? "/" : ""}`;

	function attachFile()
	{
		const attached = attachContext(
			sessionId,
			{
				kind: "file",
				path: mention,
			},
		);
		if (attached) return;
		toast(
			{
				kind: "error",
				message: "Open the chat input to attach context.",
			},
		);
	}

	return (
		<DiffFileMenuItems
			path={path}
			absolutePath={absolutePath}
			isDirectory={isDirectory}
			mark={mark}
			wholeFile={wholeFile}
			unreadReason={unreadReason}
			onShowWholeFile={onShowWholeFile}
			{...(openFileShortcut === undefined
				? {}
				:
					{
						openFileShortcut,
					})}
			onAttachFile={canMentionPath(mention) ? attachFile : undefined}
			onOpenFile={onOpenFile}
			renderFileMenuItems={
				cannotOpen
					? undefined
					: ({separatorBefore}) => (
							<>
								{separatorBefore && <MenuSeparator />}
								<OpenInSubmenu path={absolutePath} isDirectory={isDirectory} />
								<ShowInFinderItem path={absolutePath} />
							</>
						)
			}
		/>
	);
}

function CenteredMessage({children, detail}: {children: ReactNode; detail?: string})
{
	return (
		<div className="flex h-full w-full flex-col items-center justify-center gap-3 px-4 py-4 text-center">
			<p className="max-w-[36ch] text-pretty break-words text-body text-primary">{children}</p>
			{detail !== undefined && (
				<p className="max-w-[36ch] text-pretty break-words text-footnote text-ink-muted">{detail}</p>
			)}
		</div>
	);
}

/** Upstream's loading state: a large spinner labelled "Loading changes", no text. */
function LoadingChanges()
{
	return (
		<div className="flex h-full w-full items-center justify-center">
			<span role="status" aria-label="Loading changes" className="flex text-ink-muted">
				<Loader2 aria-hidden="true" className="size-6 animate-spin" />
			</span>
		</div>
	);
}

/** Upstream's failed load: a warning alert that either promises an automatic retry or offers Try again. */
function LoadFailure({
	failure,
}: {
	failure:
	{
		retrying: boolean;
		onRetry: () => void;
	};
})
{
	return (
		<div
			role="alert"
			className="flex h-full w-full flex-col items-center justify-center gap-3 px-4 py-4 text-center"
		>
			<TriangleAlert aria-hidden="true" className="size-5 text-ink-muted" />
			<p className="max-w-[36ch] text-pretty break-words text-body text-primary">Couldn’t load the changes</p>
			{failure.retrying ? (
				<p className="max-w-[36ch] text-footnote text-ink-muted">It will try again on its own.</p>
			) : (
				<button
					type="button"
					onClick={failure.onRetry}
					className="h-7 cursor-pointer rounded-r6 px-2.5 text-body text-primary shadow-[inset_0_0_0_1px_var(--color-border)] hover:bg-fill-ghost-hover"
				>
					Try again
				</button>
			)}
		</div>
	);
}

/**
 * The last file that starts at or above the top of the diff scroller, whose header is pinned there. It measures file
 * roots because a header has no box while its file is out of view (see {@link scrollToFile}).
 */
function fileInView(scroller: EventTarget): string | null
{
	if (!(scroller instanceof HTMLElement)) return null;
	const top = scroller.getBoundingClientRect().top;
	let inView: string | null = null;
	for (const root of scroller.querySelectorAll<HTMLElement>("[data-diff-file-path]"))
	{
		if (root.getBoundingClientRect().top > top + 1) break;
		inView = root.dataset["diffFilePath"] ?? inView;
	}
	return inView;
}

/** Upstream `d1`: a first file further above the viewport's top than this gives way to a second that shows more. */
const FILE_LEFT_BEHIND_PX = 16;

/**
 * Upstream's diff `fileInView` (shared-944 `d1`), which the floating message box names: the file last jumped to while it
 * is on screen, else the first unfolded file on screen, or the second once the first is mostly scrolled away. Before
 * the diff has a scroller it is the file last jumped to.
 */
function openFileInView(
	body: HTMLElement | null,
	jumpedTo: string | null,
	folded: ReadonlyMap<string, boolean>,
): string | null
{
	const roots = [...(body?.querySelectorAll<HTMLElement>("[data-diff-file-path]") ?? [])];
	const scroller = roots[0] === undefined ? null : scrollParent(roots[0]);
	if (scroller === null) return roots.length === 0 ? null : jumpedTo;
	const view = scroller.getBoundingClientRect();
	const open = roots
		.map((root) => (
		{
			path: root.dataset["diffFilePath"] ?? null,
			box: root.getBoundingClientRect(),
		}))
		.filter(({path, box}) => box.bottom > view.top && box.top < view.bottom && path !== null && !folded.get(path));
	if (jumpedTo !== null && open.some(({path}) => path === jumpedTo)) return jumpedTo;
	const [first, second] = open;
	if (first === undefined) return null;
	const leftBehind =
		second !== undefined &&
		first.box.top - view.top < -FILE_LEFT_BEHIND_PX &&
		first.box.bottom - view.top < view.bottom - second.box.top;
	return leftBehind ? second.path : first.path;
}

/** The gutter-commented line's text and language from the file's patch, sent as the comment's snippet. */
function commentSnippet(
	file: SessionDiffFile,
	{side, line, endLine}: DiffLineRange,
): Pick<DiffCommentTarget, "snippet" | "lang">
{
	const snippet =
		file.patch === null || file.binary ? undefined : diffSideSnippet(file.patch, side, line, endLine ?? line);
	if (snippet === undefined) return {};
	const lang = detectLanguage(file.path);
	return lang === null
		?
			{
				snippet,
			}
		:
			{
				snippet,
				lang,
			};
}

function isUnavailable(file: SessionDiffFile): boolean
{
	return file.binary;
}

/** Upstream `qn`: the mark scope key of a local git comparison; session edits and turns get no marks. */
function markScopeKey(scope: string): string | undefined
{
	const parsed = parseDiffScope(scope);
	if (parsed === null) return undefined;
	if (parsed.kind === "branch" || parsed.kind === "uncommitted") return parsed.kind;
	return parsed.kind === "commit" ? `commit:${parsed.sha}` : undefined;
}

/**
 * Upstream `mm`'s `ct`: `{sessionId, repo, diff: JSON.stringify([markScopeKey, base, head])}` for a git
 * comparison, memoized by its parts.
 */
function useMarkScope(
	sessionId: string | undefined,
	diff: SessionDiffResponse | undefined,
	scopes: SessionDiffScopesResponse | undefined,
): DiffMarkScope | undefined
{
	const key = diff?.source === "git" ? markScopeKey(diff.scope) : undefined;
	const repo = diff?.root;
	const comparison =
		key !== undefined && scopes?.kind === "git" ? JSON.stringify([key, scopes.base, scopes.head]) : undefined;
	return useMemo(
		() =>
			sessionId !== undefined && repo !== undefined && comparison !== undefined
				?
					{
						sessionId,
						repo,
						diff: comparison,
					}
				: undefined,
		[sessionId, repo, comparison],
	);
}

function sameMarkScope(a: DiffMarkScope, b: DiffMarkScope): boolean
{
	return a.sessionId === b.sessionId && a.repo === b.repo && a.diff === b.diff;
}

/** Upstream `hs`: each file's patch by path, first file wins. */
const NO_PATHS: ReadonlySet<string> = new Set();
const NO_LAZY_PATCHES: ReadonlyMap<string, string> = new Map();
interface UnreadFile
{
	patch: string | null;
	reason: string;
}

const NO_UNREAD_FILES: ReadonlyMap<string, UnreadFile> = new Map();

function patchMap(files: readonly SessionDiffFile[]): ReadonlyMap<string, string | null>
{
	const map = new Map<string, string | null>();
	for (const file of files) if (!map.has(file.path)) map.set(file.path, file.patch);
	return map;
}

/**
 * Upstream `qd`'s copy listener with cd9a11070 `T`: rewrite the clipboard to the selected diff rows as text/plain,
 * unless an editable has focus or the selection leaves the file's shadow root. A whole-content range copies every
 * hunk row of the file's patch (upstream `lp` `shownRowsOf`; local diffs are patch-only, so every hunk row is shown).
 */
function copyShownRows(body: HTMLElement, event: ClipboardEvent, files: readonly SessionDiffFile[]): void
{
	const clipboard = event.clipboardData;
	if (event.defaultPrevented || clipboard === null || isEditableDeep(body.ownerDocument.activeElement)) return;
	const target = event.target;
	const host = target instanceof Element ? diffHostOf(body, target) : null;
	const root = host?.shadowRoot;
	const selection = body.ownerDocument.defaultView?.getSelection();
	if (host === null || !root || !selection) return;
	const range = selectionRangeIn(root, selection);
	if (range === null || !root.contains(range.startContainer) || !root.contains(range.endContainer)) return;
	const text = diffCopyText(root, range, () =>
	{
		const path = host.querySelector("[data-diff-file-header]")?.getAttribute("data-diff-file-header");
		const file = files.find((candidate) => candidate.path === path);
		return file === undefined || file.binary || !file.patch ? null : shownDiffRows(getSingularPatch(file.patch));
	});
	if (text === null) return;
	event.preventDefault();
	clipboard.setData("text/plain", text);
}

/** Upstream CodeView `xc`: the nearest ancestor that scrolls vertically. */
function scrollParent(element: HTMLElement): HTMLElement | null
{
	for (let parent = element.parentElement; parent !== null; parent = parent.parentElement)
	{
		if (parent.scrollHeight > parent.clientHeight)
		{
			const {overflowY} = getComputedStyle(parent);
			if (overflowY === "auto" || overflowY === "scroll") return parent;
		}
	}
	return null;
}

/** Upstream `Cc`: whether a box overlaps the visible part of the element's scroller, clipped to the window. */
function inScrollerView(element: HTMLElement, box: DOMRect): boolean
{
	const scroller = scrollParent(element)?.getBoundingClientRect();
	const viewport = element.ownerDocument.defaultView?.innerHeight ?? 0;
	const top = Math.max(scroller?.top ?? 0, 0);
	const bottom = Math.min(scroller?.bottom ?? viewport, viewport);
	return box.bottom > top && box.top < bottom;
}

/** Upstream `Sc`: scrolls the element's scroller so its top lands back at `top`. */
function restoreTop(element: HTMLElement, top: number): void
{
	const scroller = scrollParent(element);
	if (scroller === null) return;
	const delta = Math.round(element.getBoundingClientRect().top - top);
	if (delta !== 0) scroller.scrollTop += delta;
}

function fileHeader(body: HTMLElement | null, path: string): HTMLElement | null
{
	const header = body?.querySelector(`[data-diff-file-header="${CSS.escape(path)}"]`);
	return header instanceof HTMLElement ? header : null;
}

/**
 * Upstream CodeView's file root `Oe`: the cds FileDiff, or the header itself for a file drawn without one (its header
 * isn't sticky, so it starts the file).
 */
function fileRoot(header: HTMLElement): HTMLElement
{
	const root = header.closest('[data-cds="FileDiff"]');
	return root instanceof HTMLElement ? root : header;
}

/**
 * Scrolls a file to the top. Pierre leaves the header's slot undrawn while the file is out of view, so the header has
 * no box and only its root can be scrolled to.
 */
function scrollToFile(body: HTMLElement | null, path: string): void
{
	const header = fileHeader(body, path);
	if (header === null) return;
	fileRoot(header).scrollIntoView(
		{
			block: "start",
		},
	);
}

export interface ChangesPaneViewProps
{
	/** Undefined while loading or after an error; `failure` says which. */
	diff: SessionDiffResponse | undefined;
	scopes: SessionDiffScopesResponse | undefined;
	/** The diff is being fetched again, so the one shown may be out of date. */
	refetching?: boolean;
	/** Set once a load has failed: `retrying` while the server is away, since its return refetches; else Try again. */
	failure?:
	{
		retrying: boolean;
		onRetry: () => void;
	};
	/** Host Expand/Close controls, placed at the right end of the header. */
	controls: ReactNode;
	moveHandle?: ReactNode;
	onRefresh: () => void;
	/** Opens a file in the Files pane, at `line` of the new file when given (a ⌘/Ctrl+click on a line number). */
	onOpenFile?: (path: string, line?: number) => void;
	/** Enables lazy loading of files whose patch was too large to inline. */
	fetchContext?: DiffFetchContext;
	/** The selected scope, a formatted `SessionDiffScope` (`branch`, `uncommitted`, `session`, `commit:<sha>`). */
	scope?: string;
	onSelectScope?: (scope: string) => void;
	onCopyCommitSha?: (sha: string) => void;
	/** Working-copy review findings, rendered inline beneath their diff lines. */
	findings?: readonly ReviewFinding[];
	onFixFinding?: (finding: ReviewFinding) => void;
	onDismissFinding?: (finding: ReviewFinding) => void;
	/** Fix statuses of transcript findings by id; a settled finding stays on the findings bar though resolved. */
	findingStatuses?: Readonly<Record<string, ReviewFindingStatus>>;
	/** The session is responding: the findings bar shimmers "Applying fixes…" and disables Re-run review. */
	responding?: boolean;
	/** The findings bar's Apply fixes; without it the bar has no primary action. */
	onApplyFixes?: (() => void) | undefined;
	/** The findings bar's Re-run review, offered once every finding is settled. */
	onRerunReview?: (() => void) | undefined;
	/** The findings bar's Close: hide the findings without resolving them. */
	onCloseFindings?: () => void;
	/** Enables line comments and the right-click menu, which feed this session's composer. */
	sessionId?: string;
	/** The root of the repository shown, when it isn't the cwd's. */
	repo?: string | undefined;
	/** The session's working directory: attached files are mentioned relative to it. */
	cwd?: string | undefined;
	/**
	 * Reads both sides of a file of a git diff for `patch` (upstream `fetchFileLines`). It makes
	 * the hunk separators expandable and enables Show whole file; session edits never get it.
	 */
	loadFileSides?: (file: SessionDiffFile, patch: string) => Promise<FileSides>;
	/** The session's PR, for the header chip after the scope label. */
	pullRequest?: PullRequestSummary | null;
	ghStatus?: GhStatus | undefined;
}

/**
 * claude.ai/code's Changes pane: a 32px header (Show files, diff scope, Move,
 * Go to file, settings, Expand, Close) over one `@pierre/diffs` file per
 * changed path inside the library's virtualizer, with sticky collapsible file
 * headers and the empty, unavailable and large-diff states.
 */
export function ChangesPaneView({
	diff,
	scopes,
	refetching = false,
	failure,
	controls,
	moveHandle,
	onRefresh,
	onOpenFile,
	fetchContext,
	scope = BRANCH_SCOPE,
	onSelectScope = noop,
	onCopyCommitSha = noop,
	findings = NO_FINDINGS,
	onFixFinding = noop,
	onDismissFinding = noop,
	findingStatuses = NO_STATUSES,
	responding = false,
	onApplyFixes,
	onRerunReview,
	onCloseFindings = noop,
	sessionId,
	repo,
	cwd,
	loadFileSides,
	pullRequest = null,
	ghStatus,
}: ChangesPaneViewProps)
{
	const repoTile = repoTileOf(repo);
	const commentPath = (path: string) => (repo === undefined ? path : resolveAbsoluteDiffPath(repo, path));
	const comments = useDiffComments(sessionId);
	const {activeId: activeCommentId} = useDiffCommentEditing(sessionId);
	// Upstream `KT` counts every non-dismissed finding: settled transcript findings stay on the bar.
	const barFindings = useMemo(
		() => findings.filter((finding) => !finding.resolved || isSettledStatus(findingStatuses[finding.id])),
		[findings, findingStatuses],
	);
	const iconSet = useActiveFileTypeIconSet();
	const files = diff?.files ?? NO_FILES;
	const hasFiles = files.length > 0;
	const large = isLargeDiff(files);
	const [collapsedOverrides, setCollapsedOverrides] = useState<Record<string, boolean>>({});
	const {settings, loaded, setSetting} = useSettings();
	const showFiles = settings.diffShowTree;
	const listOnRight = useFileColumnOnRight();
	// A hidden side panel keeps the pane mounted, which then takes no keys and shows no tip.
	const outOfSight = useContext(PanePagesContext)?.shown === false;
	useShortcut(
		"toggle_changes_file_list",
		() =>
		{
			setSetting("diffShowTree", !showFiles);
		},
		{
			disabled: outOfSight,
		},
	);
	const headerRef = useRef<HTMLDivElement>(null);
	const paneWidth = useElementWidth(headerRef);
	const [showFilesButton, setShowFilesButton] = useState<HTMLButtonElement | null>(null);
	const fileListTip = useCoachMarkSeen(DIFF_FILE_LIST_COACH_MARK_KEY);
	const fileListTipOpen =
		loaded &&
		!outOfSight &&
		!showFiles &&
		paneWidth >= FILE_LIST_FIT_MIN_WIDTH &&
		// Upstream gates on fileCount >= 2 too; its "Browse the changed file" singular is unreachable ICU boilerplate.
		files.length >= 2 &&
		!fileListTip.hidden &&
		showFilesButton !== null;
	const bodyRef = useRef<HTMLDivElement>(null);
	const canFitSplit = useSplitFit(bodyRef, hasFiles && settings.diffStyle === "split");
	const view: DiffViewOptions =
	{
		diffStyle: settings.diffStyle === "split" && canFitSplit ? "split" : "unified",
		wordWrap: settings.diffWordWrap,
		wordDiff: settings.diffWordDiff,
	};
	const [activePath, setActivePath] = useState<string | null>(null);
	// Upstream `um`'s `jl(Ut, dn)`: `dn` re-arms the occurrence highlight when the session or diff scope changes.
	useDiffOccurrenceHighlight(bodyRef, JSON.stringify([sessionId ?? null, scope]));
	const selectionMatch = useCodeThemeSelectionMatch();
	const scopeLabel = scopeLabelOf(scope, diff, scopes);
	// Upstream `Vm`: with no scope to name, a plain title says what the pane is, except while it is still loading.
	const titled =
		scopeLabel === null && (scopes?.kind === "no-git" || failure !== undefined || diff?.source === "session-edits");
	const selectedCommitSha = commitShaOf(scope);
	const unavailableCount = files.filter(isUnavailable).length;
	const baseMarkScope = useMarkScope(sessionId, diff, scopes);
	const someMarkable = files.some((file) => canMarkPatch(file.patch));
	const patches = useMemo(() => patchMap(files), [files]);
	const marks = useMemo<DiffMarksContextValue | undefined>(
		() =>
			baseMarkScope !== undefined && someMarkable
				?
					{
						scope: baseMarkScope,
						patches,
					}
				: undefined,
		[baseMarkScope, someMarkable, patches],
	);
	const markScope = marks?.scope;
	// Upstream `On`: a large diff whose patches can't be marked says so after the collapsed note.
	const noMarks = large && files.length > 0 && baseMarkScope !== undefined && !someMarkable;
	const largeNote: LargeDiffNote | null = large
		? noMarks
			? "collapsed-no-marks"
			: "collapsed"
		: noMarks
			? "no-marks"
			: null;
	// Upstream's `tool-results` source: the list comes from the transcript, so changes made by commands are missing.
	const partial = diff?.source === "session-edits" && hasFiles;
	const hasListNotes = partial || largeNote !== null;

	// Upstream `qd` copy effect (ungated): a copy inside one file's diff puts only its shown rows on the clipboard.
	const copyFiles = useRef(files);
	copyFiles.current = files;
	useEffect(() =>
	{
		const body = bodyRef.current;
		if (body === null) return undefined;
		const onCopy = (event: ClipboardEvent) =>
		{
			copyShownRows(body, event, copyFiles.current);
		};
		body.addEventListener("copy", onCopy);
		return () =>
		{
			body.removeEventListener("copy", onCopy);
		};
	}, []);

	// A new comparison starts over; a refetch of the same one keeps each file's collapse (upstream's per-path map).
	const servedScope = diff?.scope;
	useEffect(() =>
	{
		setCollapsedOverrides({});
	}, [servedScope]);

	// Upstream `Is`: a marked file whose patch changed under the same comparison is announced unmarked. Until then
	// its collapse reads the patches last announced, as upstream's per-file collapse state (`Tp`) holds it collapsed.
	const markKey =
		markScope === undefined ? undefined : `${markScope.sessionId}\n${markScope.repo}\n${markScope.diff}`;
	const announcedPatches = useRef<
		|
		  {
				key: string;
				patches: ReadonlyMap<string, string | null>;
		  }
		| undefined
	>(undefined);
	const announced = announcedPatches.current?.key === markKey ? announcedPatches.current?.patches : undefined;
	const isCollapsed = (file: SessionDiffFile) =>
		collapsedOverrides[file.path] ??
		(large ||
			(markScope !== undefined &&
				fileMarkStatus(
					markScope,
					file.path,
					announced?.has(file.path) === true ? announced.get(file.path) : file.patch,
				) === "marked"));
	/** Each file's collapse as last rendered (upstream `Tp`'s state), for listeners that run before the next render. */
	const renderedCollapse = useRef<ReadonlyMap<string, boolean>>(new Map());
	renderedCollapse.current = new Map(files.map((file) => [file.path, isCollapsed(file)]));

	/** The file last picked in the file list or reached by a scroll target, for {@link openFileInView}. */
	const jumpedTo = useRef<string | null>(null);
	const publishFile = usePaneFilePublisher(repoTile ?? "changes");
	const publishFileInView = () =>
	{
		const path = openFileInView(bodyRef.current, jumpedTo.current, renderedCollapse.current);
		publishFile(path === null ? null : commentPath(path));
	};
	// After every render, since any of them can fold, add or resize files.
	useEffect(publishFileInView);

	/** Upstream CodeView's held anchor (`ht`): the header's top before a collapse toggle, restored after it. */
	const heldAnchor = useRef<
	{
		path: string;
		top: number;
	} | null>(null);
	useLayoutEffect(() =>
	{
		const held = heldAnchor.current;
		heldAnchor.current = null;
		const header = held === null ? null : fileHeader(bodyRef.current, held.path);
		if (held !== null && header !== null) restoreTop(fileRoot(header), held.top);
	}, [collapsedOverrides]);

	// Upstream `Ms` [`xt`]: marking collapses the file and unmarking expands it. A header on screen holds its place,
	// once per burst of patch-change announcements so several expanding files don't jump the scroll.
	useEffect(() =>
	{
		if (markScope === undefined) return undefined;
		return subscribeMarkChanges((scope, path, marked, burst) =>
		{
			if (!sameMarkScope(scope, markScope)) return;
			if (renderedCollapse.current.get(path) === marked) return;
			const header = fileHeader(bodyRef.current, path);
			const box = header?.getBoundingClientRect();
			if (header !== null && box !== undefined && inScrollerView(fileRoot(header), box) && burst?.held !== true)
			{
				heldAnchor.current =
				{
					path,
					top: box.top,
				};
				if (burst !== undefined) burst.held = true;
			}
			setCollapsedOverrides((previous) => (
			{
				...previous,
				[path]: marked,
			}));
		});
	}, [markScope]);

	useEffect(() =>
	{
		const previous = announcedPatches.current;
		announcedPatches.current =
			markKey === undefined
				? undefined
				:
					{
						key: markKey,
						patches,
					};
		if (markScope !== undefined && previous !== undefined && previous.key === markKey)
		{
			notifyPatchChanges(markScope, previous.patches, patches);
		}
	}, [markKey, markScope, patches]);

	// Upstream `Ke` and `Xe`, reset when the comparison changes (`Ge`): the files shown whole from the menu, and the
	// files whose loader gave up, with why and the patch it gave up on (a new patch is loaded anew).
	const [wholeFileToggles, setWholeFileToggles] = useState<
	{
		scope: string | undefined;
		paths: ReadonlySet<string>;
	}>(() => (
	{
		scope: undefined,
		paths: new Set(),
	}));
	const [unreadFiles, setUnreadFiles] = useState<
	{
		scope: string | undefined;
		patches: ReadonlyMap<string, UnreadFile>;
	}>(() => (
	{
		scope: undefined,
		patches: new Map(),
	}));
	const wholeFilePaths = wholeFileToggles.scope === servedScope ? wholeFileToggles.paths : NO_PATHS;
	const unreadPatches = unreadFiles.scope === servedScope ? unreadFiles.patches : NO_UNREAD_FILES;
	const fileLoader = diff?.source === "git" ? loadFileSides : undefined;
	const canLoadFiles = fileLoader !== undefined;
	const {viewImage, dialog: imageDialog} = useChangesImageDialog(
		fetchContext?.sessionId,
		fetchContext?.scope ?? scope,
		repo,
	);
	// Session edits have no checkout to read an image's sides from.
	const images: ImageViewer | undefined =
		viewImage !== undefined && diff?.source === "git"
			?
				{
					viewImage,
					stale: refetching,
				}
			: undefined;
	// The patches of files fetched lazily (too large to inline): upstream decides `Id` and hidden-line jumps on the
	// rendered fileDiff, which for such a file is the fetched patch.
	const [lazyPatches, setLazyPatches] = useState<
	{
		scope: string | undefined;
		patches: ReadonlyMap<string, string>;
	}>(() => (
	{
		scope: undefined,
		patches: new Map(),
	}));
	const fetchedPatches = lazyPatches.scope === servedScope ? lazyPatches.patches : NO_LAZY_PATCHES;
	const patchOf = (file: SessionDiffFile): string | null => file.patch ?? fetchedPatches.get(file.path) ?? null;
	const notePatch = useCallback(
		(path: string, patch: string) =>
		{
			setLazyPatches((previous) =>
			{
				const known = previous.scope === servedScope ? previous.patches : NO_LAZY_PATCHES;
				if (known.get(path) === patch) return previous;
				return {
					scope: servedScope,
					patches: new Map(known).set(path, patch),
				};
			});
		},
		[servedScope],
	);

	/** Upstream `Jt`'s anchor: a line kept in place across the whole-file toggle until the user scrolls. */
	const pendingAnchor = useRef<LineAnchor | null>(null);
	const restoreAnchor = useCallback(() =>
	{
		const anchor = pendingAnchor.current;
		const header = anchor === null ? null : fileHeader(bodyRef.current, anchor.path);
		const scroller = header === null ? null : scrollParent(header);
		if (anchor !== null && scroller !== null) restoreLineAnchor(scroller, anchor);
	}, []);
	useLayoutEffect(restoreAnchor, [restoreAnchor, wholeFileToggles]);
	useEffect(() =>
	{
		const body = bodyRef.current;
		if (body === null) return undefined;
		const cancel = () =>
		{
			pendingAnchor.current = null;
		};
		const events = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
		for (const type of events)
			body.addEventListener(
				type,
				cancel,
				{
					capture: true,
					passive: true,
				},
			);
		return () =>
		{
			for (const type of events)
				body.removeEventListener(
					type,
					cancel,
					{
						capture: true,
					},
				);
		};
	}, [hasFiles]);

	/** Upstream `Jt`: toggles the file's whole-file view, expanding a collapsed file or keeping the line in view. */
	function showWholeFile(path: string, show: boolean)
	{
		setWholeFileToggles((previous) =>
		{
			const paths = new Set(previous.scope === servedScope ? previous.paths : NO_PATHS);
			if (show) paths.add(path);
			else paths.delete(path);
			return {
				scope: servedScope,
				paths,
			};
		});
		const file = files.find((candidate) => candidate.path === path);
		if (show && file !== undefined && isCollapsed(file))
		{
			setCollapsedOverrides((previous) => (
			{
				...previous,
				[path]: false,
			}));
			return;
		}
		const header = fileHeader(bodyRef.current, path);
		const scroller = header === null ? null : scrollParent(header);
		if (scroller === null) return;
		const rootFontSize = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
		const offset = stickyHeaderOffset(Number.isFinite(rootFontSize) ? rootFontSize : 16);
		// "Show changes only" skips this file's lines that are about to fold.
		const fileDiff = !show && file?.patch ? getSingularPatch(file.patch) : undefined;
		const folding = (candidate: string, side: "additions" | "deletions", line: number) =>
			!show && candidate === path && (fileDiff === undefined || !lineInHunks(fileDiff, side, line));
		const filtered = findLineAnchor(scroller, offset, folding);
		pendingAnchor.current =
			filtered !== null && filtered.viewportOffset < scroller.getBoundingClientRect().height
				? filtered
				: findLineAnchor(scroller, offset);
	}

	/** Upstream `Qe`: adds a file to the whole-file set (never removes one). */
	const addWholeFile = useCallback(
		(path: string) =>
		{
			setWholeFileToggles((previous) =>
			{
				const paths = previous.scope === servedScope ? previous.paths : NO_PATHS;
				if (previous.scope === servedScope && paths.has(path)) return previous;
				return {
					scope: servedScope,
					paths: new Set(paths).add(path),
				};
			});
		},
		[servedScope],
	);
	/** Upstream `Ld`/`Fd`: the jump's line sits in a collapsed gap of the file's patch, so the file must show whole. */
	const jumpNeedsWholeFile = useCallback(
		(file: SessionDiffFile, patch: string, anchor: DiffLineAnchor) =>
			canLoadFiles && !file.binary && !lineInHunks(getSingularPatch(patch), anchor.side, anchor.line),
		[canLoadFiles],
	);
	/** A jump into a lazily fetched file whose patch hadn't arrived: decided once it does (upstream's pending `mn`). */
	const pendingJump = useRef<
	{
		scope: string | undefined;
		path: string;
		anchor: DiffLineAnchor;
	} | null>(null);
	useEffect(() =>
	{
		const pending = pendingJump.current;
		if (pending === null) return;
		const file = files.find((candidate) => candidate.path === pending.path);
		if (pending.scope !== servedScope || file === undefined)
		{
			pendingJump.current = null;
			return;
		}
		const patch = file.patch ?? fetchedPatches.get(file.path);
		if (patch === undefined) return;
		pendingJump.current = null;
		if (jumpNeedsWholeFile(file, patch, pending.anchor)) addWholeFile(file.path);
	});

	// Upstream's scroll-target consumers (c44d00c7f `yi` for fuzzy paths; the single-file card's `Ac` loop, which
	// matches local's one FileDiff per file; the multi-file `of`'s whole-file-on-hidden-line rule).
	const scrollTarget = useDiffScrollTarget(sessionId);
	const cancelScroll = useRef<(() => void) | null>(null);
	useEffect(
		() => () =>
		{
			cancelScroll.current?.();
		},
		[],
	);
	const codeFontSize = settings.codeFontSize;
	useEffect(() =>
	{
		const body = bodyRef.current;
		// Upstream `Yn`: a hidden pane leaves the target for when it shows.
		if (sessionId === undefined || scrollTarget === undefined || body?.offsetParent == null) return;
		if (scrollTarget.tileId !== repoTile) return;
		// A comment names another repository's file by its absolute path.
		const targetPath =
			repo !== undefined && scrollTarget.filePath.startsWith(`${repo}/`)
				? scrollTarget.filePath.slice(repo.length + 1)
				: scrollTarget.filePath;
		if (scrollTarget.fuzzy === true)
		{
			const path = resolveFuzzyDiffPath(
				targetPath,
				files.map((file) => file.path),
			);
			if (path === null) clearDiffScrollTarget(sessionId);
			else
				scrollToDiffLine(
					sessionId,
					path,
					{
						tileId: repoTile,
						...(scrollTarget.anchor === undefined
							? {}
							:
								{
									anchor: scrollTarget.anchor,
								}),
					},
				);
			return;
		}
		clearDiffScrollTarget(sessionId);
		const file = files.find((candidate) => candidate.path === targetPath);
		if (file === undefined) return;
		jumpedTo.current = file.path;
		setActivePath(file.path);
		setCollapsedOverrides((previous) => (
		{
			...previous,
			[file.path]: false,
		}));
		cancelScroll.current?.();
		cancelScroll.current = null;
		const {anchor} = scrollTarget;
		if (anchor === undefined)
		{
			scrollToFile(body, file.path);
			return;
		}
		const patch = file.patch ?? fetchedPatches.get(file.path);
		pendingJump.current = null;
		if (patch === undefined)
			pendingJump.current =
			{
				scope: servedScope,
				path: file.path,
				anchor,
			};
		else if (jumpNeedsWholeFile(file, patch, anchor)) addWholeFile(file.path);
		requestAnimationFrame(() =>
		{
			const root = body.querySelector(`[data-diff-file-path="${CSS.escape(file.path)}"]`);
			if (root !== null) cancelScroll.current = startScrollToLine(root, anchor, codeRowLeadingPx(codeFontSize));
		});
		// Each request is cleared as it's taken, so a re-run for any other dependency finds no target.
	}, [
		scrollTarget,
		repoTile,
		repo,
		files,
		sessionId,
		servedScope,
		fetchedPatches,
		codeFontSize,
		jumpNeedsWholeFile,
		addWholeFile,
	]);

	const setAllCollapsed = (collapsed: boolean) =>
	{
		setCollapsedOverrides(Object.fromEntries(files.map((file) => [file.path, collapsed])));
	};

	function selectFile(path: string)
	{
		jumpedTo.current = path;
		setActivePath(path);
		setCollapsedOverrides((previous) => (
		{
			...previous,
			[path]: false,
		}));
		scrollToFile(bodyRef.current, path);
	}

	let body: ReactNode;
	if (diff === undefined)
	{
		body = failure === undefined ? <LoadingChanges /> : <LoadFailure failure={failure} />;
	}
	else if (hasFiles)
	{
		body = (
			<DiffMarksContext value={marks}>
				<div className={`flex min-h-0 flex-1${listOnRight ? " flex-row-reverse" : ""}`}>
					<ChangedFilesSidebar
						shown={showFiles}
						onShownChange={(shown) =>
						{
							setSetting("diffShowTree", shown);
						}}
						files={files}
						groupByFolder={settings.diffGroupByFolder}
						groupByKind={settings.diffGroupByKind}
						activePath={activePath}
						onSelectFile={selectFile}
						{...(onOpenFile
							?
								{
									onOpenFile,
								}
							: {})}
						rowMenu={
							sessionId === undefined
								? undefined
								: (path, isDirectory) =>
									{
										// Upstream `fp`: the header's menu plus Open file ⌘↵; folders get no Open file. Upstream's
										// tree-row menu (c44d00c7f `vp`) passes no wholeFile, so Show whole file stays a header item.
										const cannotOpen =
											!isDirectory &&
											files.find((file) => file.path === path)?.status === "deleted";
										return (
											<ChangesFileMenu
												sessionId={sessionId}
												cwd={cwd}
												path={path}
												absolutePath={resolveAbsoluteDiffPath(diff.root, path)}
												cannotOpen={cannotOpen}
												isDirectory={isDirectory}
												openFileShortcut="cmd+enter"
												onOpenFile={
													onOpenFile && !isDirectory && !cannotOpen
														? () =>
															{
																onOpenFile(path);
															}
														: undefined
												}
											/>
										);
									}
						}
						commits={scopes?.kind === "git" ? scopes.commits : []}
						totalCommits={scopes?.kind === "git" ? scopes.totalCommits : 0}
						selectedCommitSha={selectedCommitSha}
						onSelectCommit={(sha) =>
						{
							onSelectScope(sha === null ? BRANCH_SCOPE : commitScope(sha));
						}}
						onCopyCommitSha={onCopyCommitSha}
					/>
					<div
						ref={bodyRef}
						data-diff-pane-body=""
						style={
							selectionMatch === undefined
								? undefined
								:
									{
										"--code-theme-selection-match-bg": selectionMatch,
									}
						}
						tabIndex={-1}
						onScrollCapture={(event) =>
						{
							const inView = fileInView(event.target);
							if (inView !== null) setActivePath(inView);
							publishFileInView();
						}}
						className="flex min-h-0 min-w-0 flex-1 flex-col outline-none"
					>
						{/* The headers' "…" dropdown root sits outside every file's context menu (see DiffFileMenuHost). The
					    button shows once diffFileMenuButtonShown's gate passes: a viewed mark here, or the whole-file
					    toggle (changes-pane-collapsed-context-threshold). */}
						<DiffFileMenuHost>
							<Virtualizer
								className="min-h-0 flex-1 overflow-y-auto text-primary [overflow-anchor:none]"
								contentClassName="flex flex-col pb-2"
							>
								{/* The header's badge shows the note; this copy is for screen readers. */}
								{largeNote !== null && (
									<div className="sr-only" data-visually-hidden="true">
										<LargeDiffNoteText note={largeNote} />
									</div>
								)}
								{files.map((file) =>
								{
									const load = file.binary ? undefined : fileLoader;
									const fileCanLoad = load !== undefined;
									const findingCount = findings.filter(
										(finding) => !finding.resolved && finding.file === file.path,
									).length;
									const commentLines = [...comments.queued, ...comments.drafts]
										.filter((comment) => isInDiffOf(comment, commentPath(file.path)))
										.map((comment) => (
										{
											side: comment.side,
											line: comment.endLine ?? comment.line,
										}));
									// Upstream `Id`: a comment on an unmodified line needs the whole file to sit on its line.
									const shownPatch = patchOf(file);
									const commentLocked =
										fileCanLoad &&
										shownPatch !== null &&
										commentLines.length > 0 &&
										commentsNeedWholeFile(getSingularPatch(shownPatch), commentLines);
									const locked = findingCount > 0 || commentLocked;
									const shown = locked || wholeFilePaths.has(file.path);
									const expandUnchanged = fileCanLoad && shown;
									const lastUnread = unreadPatches.get(file.path);
									const unread = lastUnread?.patch === file.patch ? lastUnread : undefined;
									const wholeFile = wholeFileState(
										{
											offered: fileCanLoad,
											hasHunks: file.additions + file.deletions > 0,
											status: file.status,
											loaderGaveUp: unread !== undefined,
											shown,
											locked,
										},
									);
									const whole: WholeFileProps =
									{
										loadFileSides:
											load === undefined ? undefined : async (patch) => load(file, patch),
										onLoaderGaveUp: (reason) =>
										{
											setUnreadFiles((previous) =>
											{
												const patches = new Map(
													previous.scope === servedScope ? previous.patches : NO_UNREAD_FILES,
												);
												patches.set(
													file.path,
													{
														patch: file.patch,
														reason,
													},
												);
												return {
													scope: servedScope,
													patches,
												};
											});
										},
										expandUnchanged,
										onRendered: restoreAnchor,
										offered: canLoadFiles,
										onPatch: (patch) =>
										{
											notePatch(file.path, patch);
										},
									};
									const annotations = [
										...findingAnnotations(
											findings,
											file.path,
											{
												onFix: onFixFinding,
												onDismiss: onDismissFinding,
											},
											sessionId,
										),
										...(sessionId === undefined
											? []
											: commentAnnotations(
													sessionId,
													comments.drafts,
													comments.queued,
													commentPath(file.path),
													shownPatch === null || file.binary || expandUnchanged
														? undefined
														: diffLineRanges(shownPatch),
												)),
									];
									const absolutePath = resolveAbsoluteDiffPath(diff.root, file.path);
									// Upstream `cannotOpen`: a deleted file has nothing on disk to open or reveal.
									const cannotOpen = file.status === "deleted";
									const fileOpener =
										onOpenFile && !cannotOpen
											? () =>
												{
													onOpenFile(file.path);
												}
											: undefined;
									const fileLineOpener =
										onOpenFile && !cannotOpen
											? (line: number) =>
												{
													onOpenFile(file.path, line);
												}
											: undefined;
									const headerMenu =
										sessionId === undefined ? undefined : (
											<ChangesFileMenu
												sessionId={sessionId}
												cwd={cwd}
												path={file.path}
												absolutePath={absolutePath}
												cannotOpen={cannotOpen}
												onOpenFile={fileOpener}
												wholeFile={wholeFile}
												unreadReason={unread?.reason}
												onShowWholeFile={showWholeFile}
											/>
										);
									const changesFile = (
										<ChangesFile
											file={file}
											view={view}
											collapsed={isCollapsed(file)}
											onCollapsedChange={(collapsed) =>
											{
												// Upstream `gt`: the header's chevron holds its place too.
												const header = fileHeader(bodyRef.current, file.path);
												if (header !== null)
												{
													heldAnchor.current =
													{
														path: file.path,
														top: header.getBoundingClientRect().top,
													};
												}
												if (!collapsed) fetchContext?.scheduler.prioritize(fetchKey(file));
												setCollapsedOverrides((previous) => (
												{
													...previous,
													[file.path]: collapsed,
												}));
											}}
											// Upstream passes the handler for a deleted file too: its header button stays, disabled.
											onOpenFile={
												onOpenFile
													? () =>
														{
															onOpenFile(file.path);
														}
													: undefined
											}
											onOpenFileAtLine={fileLineOpener}
											headerMenu={headerMenu}
											fetchContext={fetchContext}
											whole={whole}
											images={images}
											annotations={annotations.length === 0 ? undefined : annotations}
											selectedLines={activeDiffCommentRange(
												comments,
												activeCommentId,
												commentPath(file.path),
											)}
											onRequestChanges={
												sessionId === undefined
													? undefined
													: (target) =>
														{
															openDiffCommentDraft(
																sessionId,
																{
																	path: commentPath(file.path),
																	tileId: repoTile,
																	...target,
																	...commentSnippet(file, target),
																},
															);
														}
											}
										/>
									);
									return (
										<DiffFileRoot
											key={file.path}
											path={file.path}
											scheduler={fetchContext?.scheduler}
											fileKey={fetchKey(file)}
											collapsed={isCollapsed(file)}
											// Upstream `clearHighlight`: a press in this file drops a revealed comment's highlight.
											onPointerDownCapture={
												sessionId === undefined
													? undefined
													: () =>
														{
															clearDiffCommentHighlight(
																sessionId,
																{
																	path: commentPath(file.path),
																},
															);
														}
											}
										>
											{sessionId === undefined ? (
												changesFile
											) : (
												<DiffContextMenu
													sessionId={sessionId}
													path={commentPath(file.path)}
													patch={shownPatch}
												>
													{changesFile}
												</DiffContextMenu>
											)}
										</DiffFileRoot>
									);
								})}
								{unavailableCount > 0 && (
									<p className="px-3 py-4 text-center text-body text-ink-muted">
										Diff content unavailable for {unavailableCount}{" "}
										{unavailableCount === 1 ? "file" : "files"}.
									</p>
								)}
							</Virtualizer>
						</DiffFileMenuHost>
					</div>
				</div>
			</DiffMarksContext>
		);
	}
	else if (scopes?.kind === "no-git" && diff.source === "session-edits")
	{
		body = (
			<CenteredMessage detail="None was found for this session, or its folder couldn’t be reached.">
				Changes need a Git repository
			</CenteredMessage>
		);
	}
	else if (diff.scope === "uncommitted")
	{
		body = <CenteredMessage>No uncommitted changes</CenteredMessage>;
	}
	else
	{
		body = <CenteredMessage>No changes to show</CenteredMessage>;
	}

	return (
		<RepoTileContext value={repoTile}>
			<FileTypeIconSetContext value={iconSet}>
				<PaneHeaderRow
					label={changesPaneTitle(repo)}
					rowRef={headerRef}
					title={
						<div className={PANE_BUTTON_TITLE_ROW_CLASS}>
							{hasFiles && (
								<ShowFilesToggle
									ref={setShowFilesButton}
									pressed={showFiles}
									onToggle={() =>
									{
										setSetting("diffShowTree", !showFiles);
									}}
								/>
							)}
							<CoachMark
								open={fileListTipOpen}
								anchor={showFilesButton}
								side="bottom"
								title={`Browse all ${files.length} changed files`}
								message="Open the file list to see everything this diff touches and jump between files."
								action={
								{
									label: "Show files",
									onClick: () =>
									{
										fileListTip.markSeen();
										setSetting("diffShowTree", true);
									},
								}}
								onDismiss={fileListTip.markSeen}
								onClose={fileListTip.close}
							/>
							{scopeLabel && (
								<ScopeButton
									label={scopeLabel}
									scope={scope}
									scopes={scopes}
									onSelectScope={onSelectScope}
									afterBadge={hasListNotes}
								/>
							)}
							{titled && (
								<div className="-ms-[var(--pane-title-step,4px)] min-w-0">
									<span className="block min-w-0 truncate px-1 text-body font-control text-primary select-none">
										Changes
									</span>
								</div>
							)}
							{hasListNotes && <ListNoteBadges partial={partial} large={largeNote} />}
							{sessionId !== undefined && (
								<ChangesHeaderPrChip
									sessionId={sessionId}
									pr={pullRequest}
									ghStatus={ghStatus}
									afterBadge={hasListNotes}
								/>
							)}
						</div>
					}
					actions={
						<>
							{hasFiles && <GoToFile files={files} onSelectFile={selectFile} />}
							<SettingsMenu
								hasFiles={hasFiles}
								large={large}
								canFitSplit={canFitSplit}
								onCollapseAll={() =>
								{
									setAllCollapsed(true);
								}}
								onExpandAll={() =>
								{
									setAllCollapsed(false);
								}}
								onRefresh={onRefresh}
							/>
							{controls}
						</>
					}
					moveHandle={moveHandle}
				/>
				{sessionId !== undefined && (
					<ChangesFindingsBar
						sessionId={sessionId}
						findings={barFindings}
						statuses={findingStatuses}
						responding={responding}
						onApplyFixes={onApplyFixes}
						onRerunReview={onRerunReview}
						onClose={onCloseFindings}
					/>
				)}
				<div data-pane-body className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-b-[inherit]">
					{body}
				</div>
				{imageDialog}
			</FileTypeIconSetContext>
		</RepoTileContext>
	);
}

/** The tile of a pane that shows another repository than the cwd's; undefined for the cwd's. */
function repoTileOf(repo: string | undefined): DiffTileId | undefined
{
	return repo === undefined ? undefined : changesTileId(repo);
}

function usePersistedScope(sessionId: string, tileId: DiffTileId): [string, (scope: string) => void]
{
	const [entry, setEntry] = useState(() => (
	{
		sessionId,
		scope: loadChangesScope(sessionId, tileId),
	}));
	const current = entry.sessionId === sessionId ? entry.scope : loadChangesScope(sessionId, tileId);
	const setScope = useCallback(
		(scope: string) =>
		{
			setEntry(
				{
					sessionId,
					scope,
				},
			);
			saveChangesScope(sessionId, tileId, scope);
		},
		[sessionId, tileId],
	);
	useEffect(() =>
	{
		// Scope requests are for the cwd's Changes pane.
		if (tileId !== "changes") return undefined;
		function onRequest(event: Event)
		{
			const detail = asRecord(event instanceof CustomEvent ? event.detail : undefined);
			const scope = detail?.["scope"];
			if (detail?.["sessionId"] === sessionId && typeof scope === "string")
				setEntry(
					{
						sessionId,
						scope,
					},
				);
		}
		window.addEventListener(CHANGES_SCOPE_REQUEST_EVENT, onRequest);
		return () =>
		{
			window.removeEventListener(CHANGES_SCOPE_REQUEST_EVENT, onRequest);
		};
	}, [sessionId, tileId]);
	return [current, setScope];
}

function usePersistedReview(sessionId: string): string | null
{
	const [entry, setEntry] = useState(() => (
	{
		sessionId,
		reviewId: loadChangesReview(sessionId),
	}));
	useEffect(() =>
	{
		setEntry(
			{
				sessionId,
				reviewId: loadChangesReview(sessionId),
			},
		);
		function onRequest(event: Event)
		{
			const detail = asRecord(event instanceof CustomEvent ? event.detail : undefined);
			const reviewId = detail?.["reviewId"];
			if (detail?.["sessionId"] === sessionId && (typeof reviewId === "string" || reviewId === null))
				setEntry(
					{
						sessionId,
						reviewId,
					},
				);
		}
		window.addEventListener(CHANGES_REVIEW_REQUEST_EVENT, onRequest);
		return () =>
		{
			window.removeEventListener(CHANGES_REVIEW_REQUEST_EVENT, onRequest);
		};
	}, [sessionId]);
	return entry.sessionId === sessionId ? entry.reviewId : null;
}

/**
 * The findings a transcript "Code review" card seeded (upstream's `diff-annotations` store), shown on every scope in
 * place of the working-copy review; each scope's file list resolves which findings it can anchor.
 */
function useTranscriptFindings(sessionId: string, diff: SessionDiffResponse | undefined, repo: string | undefined)
{
	const store = useReviewFindingsState();
	const seeded = store.findingsBySession[sessionId];
	const statuses = store.findingStatusBySession[sessionId] ?? NO_STATUSES;
	const files = diff?.files;
	const paths = useMemo(() => (files ?? NO_FILES).map((file) => file.path), [files]);
	// Upstream's `repoScope` leads the scope's key, so one repository's files don't replace another's.
	const servedScope = diff === undefined || repo === undefined ? diff?.scope : `${repo}\0${diff.scope}`;
	useEffect(() =>
	{
		if (seeded !== undefined && servedScope !== undefined) resolveReviewFindingPaths(sessionId, servedScope, paths);
	}, [sessionId, seeded, servedScope, paths]);
	const findings = useMemo(
		() => (seeded === undefined ? null : transcriptReviewFindings(seeded, statuses, paths)),
		[seeded, statuses, paths],
	);
	return {
		findings,
		statuses,
		level: store.reviewLevelBySession[sessionId],
	};
}

/**
 * The working-copy review findings shown on the Uncommitted scope, with
 * "Fix this one" (sent to the chat input), "Apply fixes" (sent to the live terminal, else the chat input), "Dismiss finding" (saved as resolved)
 * and the findings bar's Close (hidden until the review is opened again).
 */
function useReviewFindings(
	sessionId: string,
	scope: string,
	diff: SessionDiffResponse | undefined,
	repo: string | undefined,
)
{
	const {findings: transcript, statuses, level} = useTranscriptFindings(sessionId, diff, repo);
	const send = useContext(TurnUndoSendContext);
	const reviewId = usePersistedReview(sessionId);
	// The review read the cwd's working copy.
	const active = transcript === null && reviewId !== null && scope === UNCOMMITTED_SCOPE && repo === undefined;
	const queryClient = useQueryClient();
	const toast = useToast();
	// useQueries, not a disabled useQuery, so sessions without a review register no query.
	const reviewQueryList: ReturnType<typeof reviewQueryOptions>[] = active ? [reviewQueryOptions(reviewId)] : [];
	const reviewQueries = useQueries(
		{
			queries: reviewQueryList,
		},
	);
	const review = reviewQueries[0];
	const hidden = useReviewFindingsHidden(sessionId, reviewId);
	const findings = transcript ?? (hidden ? NO_FINDINGS : (review?.data?.findings ?? NO_FINDINGS));
	const loadedFindings = review?.data?.findings;
	useEffect(() =>
	{
		if (loadedFindings !== undefined) scrollToFirstOpenFinding(sessionId, loadedFindings);
	}, [sessionId, loadedFindings]);

	function insert(prompt: string): void
	{
		if (!requestComposerInsert(sessionId, prompt))
		{
			toast(
				{
					kind: "error",
					message: "Open the chat input to send this fix.",
				},
			);
		}
	}

	function moveOffDismissed(list: readonly ReviewFinding[], finding: ReviewFinding, wasCurrent: boolean): void
	{
		// Upstream `dismissReviewFinding`: when the current finding goes, its neighbour becomes current and is scrolled to.
		if (!wasCurrent) return;
		const following = findingAfterDismiss(list, finding.id);
		setCurrentReviewFinding(sessionId, following?.id ?? null);
		if (following !== undefined) scrollToFinding(sessionId, following, repoTileOf(repo));
	}

	async function dismiss(finding: ReviewFinding): Promise<void>
	{
		const wasCurrent = currentReviewFinding(sessionId) === finding.id;
		if (transcript !== null)
		{
			dismissReviewFinding(sessionId, finding.id);
			moveOffDismissed(transcript, finding, wasCurrent);
			return;
		}
		const bundle = review?.data;
		if (reviewId === null || bundle === undefined) return;
		const next = bundle.findings.map((candidate) =>
			candidate.id === finding.id
				?
					{
						...candidate,
						resolved: true,
					}
				: candidate,
		);
		try
		{
			const updated = await replaceReviewFindings(reviewId, next);
			queryClient.setQueryData(reviewQueryOptions(reviewId).queryKey, updated);
			moveOffDismissed(bundle.findings, finding, wasCurrent);
		}
		catch
		{
			toast(
				{
					kind: "error",
					message: "Couldn’t dismiss the finding. Try again.",
				},
			);
		}
	}

	return {
		findings,
		fix: (finding: ReviewFinding) =>
		{
			insert(formatFixFindingPrompt(finding));
		},
		dismiss: (finding: ReviewFinding) => void dismiss(finding),
		statuses: transcript === null ? NO_STATUSES : statuses,
		// Upstream `KT` Apply fixes: the open findings go fixing and their prompt goes through the live terminal (a failed
		// send reopens them); with no live terminal the prompt lands in the composer instead.
		applyFixes: () =>
		{
			const open = findings.filter((finding) =>
				transcript === null ? !finding.resolved : (statuses[finding.id] ?? "open") === "open",
			);
			if (open.length === 0) return;
			const prompt = formatApplyFindingsPrompt(open);
			if (send === null)
			{
				insert(prompt);
				return;
			}
			const ids = transcript === null ? [] : open.map((finding) => finding.id);
			markReviewFindingsFixing(sessionId, ids);
			try
			{
				send(prompt);
			}
			catch
			{
				reopenReviewFindings(sessionId, ids);
				toast(
					{
						kind: "error",
						message: "Couldn’t send the fixes. Try again.",
					},
				);
			}
		},
		// Upstream `KT` Re-run review: `/code-review {level}` through the live terminal, else into the composer.
		rerunReview:
			transcript === null
				? undefined
				: () =>
					{
						const command = level === undefined ? "/code-review" : `/code-review ${level}`;
						if (send === null) insert(command);
						else send(command);
					},
		close: () =>
		{
			if (transcript !== null) clearReviewFindings(sessionId, true);
			else if (reviewId !== null) hideReviewFindings(sessionId, reviewId);
		},
	};
}

/**
 * The Changes pane for one session, showing the scope persisted for it (All changes by default), of the cwd's repository
 * or, with `repo`, of another one the session edited.
 */
export function ChangesPane({
	sessionId,
	cwd,
	repo,
	chrome,
}: {
	sessionId: string;
	cwd?: string | undefined;
	repo?: string | undefined;
	chrome: PaneChrome;
})
{
	const [scope, setScope] = usePersistedScope(sessionId, repoTileOf(repo) ?? "changes");
	const hideWhitespace = useSettings().settings.diffHideWhitespace;
	const diffQuery = useQuery(
		sessionDiffQueryOptions(
			sessionId,
			scope,
			{
				hideWhitespace,
				repo,
			},
		),
	);
	const scopesQuery = useQuery(sessionDiffScopesQueryOptions(sessionId, repo));
	const detail = useQuery(sessionDetailQueryOptions(sessionId)).data;
	const toast = useToast();
	const queryClient = useQueryClient();
	const scheduler = useDiffFetchScheduler(sessionId);
	const review = useReviewFindings(sessionId, scope, diffQuery.data, repo);
	const responding = useContext(SessionRespondingContext);
	useDiffAutoRefresh(sessionId, responding);
	const streamDown = useEventStreamStatus() !== null;
	const failure =
		diffQuery.data === undefined && diffQuery.isError
			?
				{
					retrying: streamDown,
					onRetry: () => void diffQuery.refetch(),
				}
			: undefined;
	const scopes = scopesQuery.data;
	const selectedCommitSha = commitShaOf(scope);
	const commitVanished =
		selectedCommitSha !== null &&
		scopes !== undefined &&
		!(scopes.kind === "git" && scopes.commits.some((commit) => commitMatches(commit, selectedCommitSha)));

	useEffect(() =>
	{
		if (commitVanished) setScope(BRANCH_SCOPE);
	}, [commitVanished, setScope]);

	async function copyCommitSha(sha: string): Promise<void>
	{
		const copied = await writeClipboardText(sha);
		toast(
			copied
				?
					{
						kind: "success",
						message: "Commit SHA copied to clipboard.",
					}
				:
					{
						kind: "error",
						message: "Couldn’t copy the commit SHA. Try again.",
					},
		);
	}

	return (
		<ChangesPaneView
			diff={diffQuery.data}
			scopes={scopes}
			refetching={diffQuery.isFetching}
			{...(failure === undefined
				? {}
				:
					{
						failure,
					})}
			controls={chrome.controls}
			moveHandle={chrome.moveHandle}
			onRefresh={() => void refreshSessionDiff(queryClient, sessionId)}
			fetchContext={
			{
				sessionId,
				scope: diffQuery.data?.scope ?? scope,
				hideWhitespace,
				repo,
				scheduler,
			}}
			loadFileSides={async (file, patch) =>
			{
				const servedScope = diffQuery.data?.scope ?? scope;
				const fileKey = fetchKey(file);
				scheduler.prioritize(fileKey);
				// Upstream `td`: one cached read per file and patch (`ed`).
				return queryClient.query(
					{
						...sessionDiffFileLinesQueryOptions(
							sessionId,
							servedScope,
							file.path,
							{
								contentKey: patchFingerprint(patch) ?? patch,
								status: file.status,
								repo,
							},
						),
						queryFn: async ({signal}) =>
							scheduler.schedule(
								{
									fileKey,
									kind: "lines",
									signal,
								},
								async () => fetchSessionDiffFileLines(sessionId, servedScope, file.path, repo),
							),
					},
				);
			}}
			scope={scope}
			onSelectScope={setScope}
			onCopyCommitSha={(sha) => void copyCommitSha(sha)}
			findings={review.findings}
			onFixFinding={review.fix}
			onDismissFinding={review.dismiss}
			findingStatuses={review.statuses}
			responding={responding}
			onApplyFixes={review.applyFixes}
			onRerunReview={review.rerunReview}
			onCloseFindings={review.close}
			sessionId={sessionId}
			repo={repo}
			cwd={cwd}
			// The session's pull request is of the cwd's branch.
			pullRequest={detail == null || repo !== undefined ? null : pullRequestSummary(detail)}
			ghStatus={detail?.ghStatus}
			onOpenFile={(path, line) =>
			{
				const root = diffQuery.data?.root;
				if (root !== undefined)
					requestFileOpen(
						sessionId,
						{
							path: resolveAbsoluteDiffPath(root, path),
							...(line === undefined
								? {}
								:
									{
										line,
									}),
						},
					);
			}}
		/>
	);
}
