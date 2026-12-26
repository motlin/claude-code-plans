import {VirtualizedFileDiff, getSingularPatch} from "@pierre/diffs";
import type {FileDiffLoadedFiles, FileDiffMetadata, GetHoveredLineResult, SelectedLineRange} from "@pierre/diffs";
import {FileDiff, GutterUtilitySlotStyles} from "@pierre/diffs/react";
import type {FileDiffOptions} from "@pierre/diffs/react";
import {ArrowUpRight, ChevronDown, ChevronRight, Plus} from "lucide-react";
import
{
	type CSSProperties,
	type ReactNode,
	createContext,
	isValidElement,
	use,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
} from "react";
import {useCodeThemeBackground} from "../../hooks/use-code-theme-background";
import {useCodeThemes} from "../../hooks/use-code-themes";
import {LazyFileTypeIcon} from "../lazy-file-type-icon";
import
{
	DIFFS_HOST_CLASS,
	diffsHostStyle,
	DIFFS_WRAP_STYLE,
	changesDiffMetrics,
	diffLineHeightStyle,
	diffsInjectedCss,
} from "./diffs-config";
import {adoptHunkHeadingCss, decorateHunkHeadings} from "./diff-hunk-heading";
import {requestOccurrenceRepaint} from "./diff-occurrence-highlight";
import {railsPostRender, tokenClampHostStyle} from "./diff-rails";
import {type FileSides, loadOrGiveUp, toLoadedFiles} from "./diff-file-lines";
import {SHOW_MORE_LINES, expandSeparatorFromClick, relabelTrailingSeparator} from "./diff-separators";
import {CdsButton} from "../ui/button";
import {Icon} from "../ui/icon";
import {DisabledReason} from "../ui/disabled-reason";
import {CDS_BUTTON_DISABLED, CDS_GHOST_PAINT_DISABLED, CDS_ICON_ONLY_DISABLED} from "../ui/cds-button-disabled";
import {IndicatorSlot, Pulse} from "../ui/pulse";
import type {DiffFileMark} from "../../lib/diff-file-marks";
import {type DiffFileFacts, headerNotes, headerTooltip} from "./diff-file-notes";
import {ContextMenu, ContextMenuTrigger, Menu, MenuContent, MenuTrigger} from "../ui/menu";
import {createMenuHandle, type MenuHandle} from "../ui/menu-handle";
import {Tooltip} from "../ui/tooltip";
import {type DiffStyle, useSettings} from "../settings-context";
import
{
	type GutterAddGuard,
	anchorSpan,
	isMultiLine,
	lineNumberOpenLine,
	selectionTarget,
	shouldSwallowGutterAdd,
} from "../../lib/diff-range-anchor";
import {LINE_NUMBER_OPENS_FILE} from "../../lib/diff-line-number-open";
import {useResolvedTheme} from "../theme-context";
import {SUPPRESS_NATIVE_MENU_POPUP_PROPS} from "../../lib/native-context-menu";

export type {DiffStyle};

/** Content rendered inline beneath one diff line, such as a review finding. */
export interface DiffFileAnnotation
{
	side: "additions" | "deletions";
	lineNumber: number;
	content: ReactNode;
}

export interface DiffFileProps
{
	/** A single-file unified diff (`git diff` output for one path). */
	patch: string;
	diffStyle?: DiffStyle;
	wordWrap?: boolean;
	/** Highlight the changed words within changed lines. */
	wordDiff?: boolean;
	defaultCollapsed?: boolean;
	/** Controlled collapse state; pair with `onCollapsedChange`. */
	collapsed?: boolean;
	onCollapsedChange?: (collapsed: boolean) => void;
	onOpenFile?: () => void;
	/** Opens the file at a new-file line: a ⌘/Ctrl+click on a line number (upstream `Gu`, `LINE_NUMBER_OPENS_FILE`). */
	onOpenFileAtLine?: ((line: number) => void) | undefined;
	/** The file menu (`DiffFileMenuItems`) the header's right-click opens. */
	headerMenu?: ReactNode;
	/** Adds the header's "…" More actions dropdown for `headerMenu` (see `diffFileMenuButtonShown`). */
	headerMenuButton?: boolean;
	/** The file's viewed mark: adds the header's Viewed check. */
	mark?: DiffFileMark | undefined;
	annotations?: readonly DiffFileAnnotation[];
	/**
	 * Enables the hovered line's gutter "+" that opens a comment card on that line, and line-number drags that open
	 * one on the dragged lines (upstream `enableLineSelection`/`enableGutterUtility: !readOnly`).
	 */
	onRequestChanges?: (target: DiffLineRange) => void;
	/** The active comment's range to highlight while no drag is under way (upstream `Et`); single lines aren't drawn. */
	selectedLines?: SelectedLineRange | null | undefined;
	/**
	 * Reads both sides of the file (upstream `td`). With it the hunk separators expand, loading
	 * the file once on the first expansion; without it (session edits: no checkout) they stay plain.
	 */
	loadFileSides?: (() => Promise<FileSides>) | undefined;
	/** Called once with the reason when the file can't be loaded (unreadable, or drifted since the patch). */
	onLoaderGaveUp?: ((reason: string) => void) | undefined;
	/** Shows every unchanged line, loading the file first; ignored for a patch without `loadFileSides`. */
	expandUnchanged?: boolean | undefined;
	/** Called after each render of the diff, as upstream's CodeView rechecks a pending scroll anchor (`xn`). */
	onRendered?: (() => void) | undefined;
	/** The file list's status and notes for the header (added/deleted ink, mode change). */
	facts?: DiffFileFacts | undefined;
}

/** Diff lines `line`..`endLine ?? line` on the old (`deletions`) or new (`additions`) side. */
export interface DiffLineRange
{
	side: "additions" | "deletions";
	line: number;
	endLine?: number | undefined;
}

/**
 * Upstream's 16px accent "+" (`Zc`) in the hovered line's gutter: the library's absolute slot style, centred
 * on the line. The injected `Ca` moves the slot to the number column's left edge (`left:5px`).
 */
const GUTTER_BUTTON_STYLE: CSSProperties =
{
	...GutterUtilitySlotStyles,
	top: "calc((var(--diffs-line-height, 1lh) - 1rem) / 2)",
	bottom: "auto",
};

export function AddCommentGutterButton({
	getHoveredLine,
	onAddComment,
}: {
	getHoveredLine: () => GetHoveredLineResult<"diff"> | undefined;
	onAddComment: (target: DiffLineRange) => void;
})
{
	return (
		<button
			type="button"
			aria-label="Add comment on this line"
			onClick={() =>
			{
				const hovered = getHoveredLine();
				if (hovered !== undefined)
				{
					onAddComment(
						{
							side: hovered.side,
							line: hovered.lineNumber,
						},
					);
				}
			}}
			className="flex size-4 cursor-pointer items-center justify-center rounded bg-fill-accent text-on-accent hover:bg-fill-accent-hover"
			style={GUTTER_BUTTON_STYLE}
		>
			<Plus aria-hidden="true" className="size-3" strokeWidth={2.5} />
		</button>
	);
}

function countChanges(fileDiff: FileDiffMetadata):
{
	added: number;
	removed: number;
}
{
	let added = 0;
	let removed = 0;
	for (const hunk of fileDiff.hunks)
	{
		added += hunk.additionLines;
		removed += hunk.deletionLines;
	}
	return {
		added,
		removed,
	};
}

function splitPath(path: string):
{
	name: string;
	dir: string;
}
{
	const slash = path.lastIndexOf("/");
	if (slash === -1)
		return {
			name: path,
			dir: "",
		};
	return {
		name: path.slice(slash + 1),
		dir: path.slice(0, slash),
	};
}

/** Upstream `Es`. */
const NOTE_CLASS = "min-w-0 shrink-[9999] truncate text-body text-muted-as-secondary";

/** Upstream `xs`/`Ss`: only the name takes the added/deleted ink. */
function nameInk(status: DiffFileFacts["status"]): string
{
	if (status === "added") return "text-success";
	if (status === "deleted") return "text-danger";
	return "text-secondary";
}

export interface DiffFileHeaderProps extends DiffFileFacts
{
	path: string;
	prevPath?: string | undefined;
	additions: number;
	deletions: number;
	collapsed: boolean;
	onToggle: () => void;
	/** Shows the hover-revealed "Open file" action when set. */
	onOpenFile?: (() => void) | undefined;
	/** Shows the "View image" action when set (upstream's gate: a bodyless image file). */
	onViewImage?: (() => void) | undefined;
	/** The diff is refetching, so its images may be out of date: "View image" is disabled with a reason. */
	imageStale?: boolean | undefined;
	/** The file menu (`DiffFileMenuItems`): upstream wraps the whole header in a ContextMenu holding it. */
	menu?: ReactNode;
	/**
	 * Adds the "…" More actions dropdown holding `menu`. Upstream's gate: a viewed mark exists, or the whole-file
	 * toggle is offered on a real (not `isSyntheticDiffRow`) file.
	 */
	showMenuButton?: boolean | undefined;
	/** The file's viewed mark (upstream `Bs`): adds the Viewed check and, when stale, the changed-since label. */
	mark?: DiffFileMark | undefined;
	/** A bodyless file (upstream `of` with no `hasBody`): aria-disabled, never toggles. */
	disabled?: boolean | undefined;
}

/** Upstream shared-944 `f4`: cds Button xs ghost iconOnly (24px, radius 6px), the same size as More and Viewed. */
const OPEN_FILE_BUTTON_CLASS =
	"flex size-6 cursor-pointer items-center justify-center rounded-r5 text-secondary hover:bg-fill-ghost-hover hover:text-primary focus-visible:text-primary aria-expanded:text-primary";
const HOVER_REVEAL_CLASS =
	"opacity-0 transition-opacity group-hover/diff-file:opacity-100 group-focus-within/diff-file:opacity-100 pointer-coarse:opacity-100";

interface MoreMenuHost
{
	handle: MenuHandle<ReactNode>;
	armed: boolean;
	arm: () => void;
	/** The trigger whose dropdown is open, by its `id`. */
	openTriggerId: string | null;
}

const MoreMenuHostContext = createContext<MoreMenuHost | null>(null);

/**
 * Upstream `ic`'s lazy dropdown root (`BK`), shared by every file header beneath it through one handle, with each
 * trigger passing its file menu as the payload. It mounts on the first hover (not touch), focus, press or key on any
 * trigger. It sits outside the headers' and the diff body's context menus: Base UI treats a Menu rendered inside a
 * ContextMenu as that menu's child, and Escape then stops closing it after a submenu has opened.
 */
export function DiffFileMenuHost({children}: {children: ReactNode})
{
	const [handle] = useState(() => createMenuHandle<ReactNode>());
	const [armed, setArmed] = useState(false);
	const [openTriggerId, setOpenTriggerId] = useState<string | null>(null);
	const host = useMemo<MoreMenuHost>(
		() => (
		{
			handle,
			armed,
			arm: () =>
			{
				setArmed(true);
			},
			openTriggerId,
		}),
		[handle, armed, openTriggerId],
	);
	return (
		<MoreMenuHostContext value={host}>
			{children}
			{armed && (
				<Menu
					handle={handle}
					onOpenChange={(open, details) =>
					{
						setOpenTriggerId(open ? (details.trigger?.id ?? null) : null);
					}}
				>
					{({payload}) => (
						<MenuContent align="end" popupProps={SUPPRESS_NATIVE_MENU_POPUP_PROPS}>
							{isValidElement(payload) ? payload : null}
						</MenuContent>
					)}
				</Menu>
			)}
		</MoreMenuHostContext>
	);
}

/**
 * Upstream `rc`: a ghost xs DotsHorizontal button with the tooltip "More actions" below it (closed while its menu is
 * open), opening the host's dropdown aligned to its end. Its color follows shared-944 `fp`: text-secondary at rest,
 * text-primary on hover, focus-visible and while its menu is open (aria-expanded).
 */
function MoreActionsButton({menu}: {menu: ReactNode})
{
	const host = use(MoreMenuHostContext);
	const id = useId();
	if (host === null) return null;
	const arm = host.armed ? undefined : host.arm;
	return (
		<span className="pointer-events-auto flex">
			<Tooltip content="More actions" side="bottom">
				<MenuTrigger
					id={id}
					handle={host.handle}
					payload={menu}
					aria-label="More actions"
					aria-haspopup="menu"
					aria-expanded={host.openTriggerId === id}
					data-cds="Button"
					data-cds-ghost=""
					data-cds-icon-only=""
					data-size="xs"
					onPointerEnter={(event) =>
					{
						if (event.pointerType !== "touch") arm?.();
					}}
					onFocus={arm}
					onPointerDown={arm}
					onMouseDown={arm}
					onKeyDown={arm}
					onClick={arm}
					className="flex size-6 cursor-pointer items-center justify-center rounded-r5 bg-transparent text-secondary hover:bg-fill-ghost-hover hover:text-primary focus-visible:text-primary aria-expanded:text-primary data-[popup-open]:bg-fill-ghost-hover"
				>
					<Icon name="DotsHorizontal" size="sm" />
				</MenuTrigger>
			</Tooltip>
		</span>
	);
}

const VIEWED_UNAVAILABLE = "This file can’t be marked as viewed. Later changes to it wouldn’t be detected.";
const VIEWED_STALE = "Changed since you viewed it";

/**
 * Upstream cds Button xs ghost iconOnly, whose paint sits on a `[data-cds-part=paint]` layer, plus `Fs` (was `lo`)
 * verbatim: a pressed check draws no selected paint, only the filled glyph, and keeps the ghost hover.
 */
const VIEWED_BUTTON_CLASS = `cds-reset group/btn relative isolate flex size-6 cursor-pointer items-center justify-center rounded-r5 text-primary hide-focus-ring focus-visible:shadow-focus ${CDS_BUTTON_DISABLED} ${CDS_ICON_ONLY_DISABLED} aria-pressed:[&_[data-cds-part=paint]]:bg-transparent aria-pressed:hover:[&_[data-cds-part=paint]]:bg-fill-ghost-hover aria-pressed:hover:[&_[data-cds-part=paint]]:bg-none`;
const PAINT_LAYER_CLASS = "absolute -z-[1] rounded-[inherit] inset-0";
const VIEWED_PAINT_CLASS = `absolute inset-0 rounded-[inherit] bg-transparent group-hover/btn:bg-fill-ghost-hover ${CDS_GHOST_PAINT_DISABLED}`;

/** Upstream `Mo`: the header's Viewed check, with the Pulse indicator and a hidden description when stale. */
function ViewedButton({mark}: {mark: DiffFileMark})
{
	const staleId = useId();
	const marked = mark.status === "marked";
	const stale = mark.status === "stale";
	return (
		<span className="pointer-events-auto flex">
			<DisabledReason reason={mark.canMark ? undefined : VIEWED_UNAVAILABLE} side="bottom">
				<Tooltip
					content={marked ? "Mark as not viewed" : "Mark as viewed"}
					detail={stale ? VIEWED_STALE : undefined}
					side="bottom"
					openWhen={() => mark.canMark}
				>
					<button
						type="button"
						aria-label="Viewed"
						aria-pressed={marked}
						aria-describedby={stale ? staleId : undefined}
						disabled={!mark.canMark}
						data-cds="Button"
						data-cds-ghost=""
						data-cds-icon-only=""
						data-size="xs"
						onClick={() =>
						{
							mark.setMarked(!marked);
						}}
						className={VIEWED_BUTTON_CLASS}
					>
						<span aria-hidden="true" className={PAINT_LAYER_CLASS}>
							<span data-cds-part="paint" className={VIEWED_PAINT_CLASS} />
						</span>
						<IndicatorSlot
							icon={<Icon name={marked ? "CheckCircleFilled" : "CheckCircle"} size="sm" />}
							indicator={stale ? <Pulse animate={false} /> : undefined}
						/>
					</button>
				</Tooltip>
			</DisabledReason>
			{stale && (
				<span id={staleId} hidden>
					{VIEWED_STALE}
				</span>
			)}
		</span>
	);
}

/** Upstream `pl`'s button: ghost xs, disabled behind a reason while the diff refetches. */
function ViewImageButton({onViewImage, stale}: {onViewImage: () => void; stale: boolean})
{
	return (
		<span className="pointer-events-auto flex">
			<DisabledReason reason={stale ? "Loading the new changes" : undefined} side="bottom">
				<Tooltip content="View image" side="bottom" openWhen={() => !stale}>
					<CdsButton
						size="xs"
						variant="ghost"
						iconOnly
						icon={<Icon name="Image" size="sm" />}
						aria-label="View image"
						disabled={stale}
						onClick={() =>
						{
							onViewImage();
						}}
					/>
				</Tooltip>
			</DisabledReason>
		</span>
	);
}

function OpenFileButton({onOpenFile}: {onOpenFile: () => void})
{
	return (
		<button
			type="button"
			aria-label="Open file"
			data-cds="Button"
			data-cds-ghost=""
			data-cds-icon-only=""
			data-size="xs"
			onClick={onOpenFile}
			className={OPEN_FILE_BUTTON_CLASS}
		>
			<ArrowUpRight aria-hidden="true" className="size-3" />
		</button>
	);
}

/** Upstream `Os`: the stats wrapper pushed to the inline end; it never shrinks. */
const STATS_WRAPPER_CLASS = "ms-auto flex shrink-0 items-center gap-[4px]";

/**
 * Upstream `ws`: +N / −N for the non-zero sides only, read aloud as one sr-only summary. Nothing at 0/0, so a binary
 * or mode-only file shows only its note.
 */
function DiffStats({additions, deletions}: {additions: number; deletions: number})
{
	if (additions === 0 && deletions === 0) return null;
	return (
		<span
			dir="ltr"
			className="flex shrink-0 items-center gap-0.5 tabular-nums [font-feature-settings:'case'] text-body"
		>
			{additions > 0 && (
				<span aria-hidden="true" className="text-diff-added">
					+{additions}
				</span>
			)}
			{deletions > 0 && (
				<span aria-hidden="true" className="text-diff-removed">
					−{deletions}
				</span>
			)}
			<span className="sr-only">
				{additions} added, {deletions} removed
			</span>
		</span>
	);
}

/** Upstream `Xs`: the old basename alone when the rename stays in one directory, else the full old path. */
function renamedFromLabel(path: string, prevPath: string): string
{
	const previous = splitPath(prevPath);
	return previous.dir === splitPath(path).dir ? previous.name : prevPath;
}

/** Upstream's 32px Changes file header: chevron, name, dir, "Renamed from", +a −r, hover "Open file". */
export function DiffFileHeader(props: DiffFileHeaderProps)
{
	const host = use(MoreMenuHostContext);
	if (host === null && props.showMenuButton === true && props.menu !== undefined)
	{
		return (
			<DiffFileMenuHost>
				<DiffFileHeaderRow {...props} />
			</DiffFileMenuHost>
		);
	}
	return <DiffFileHeaderRow {...props} />;
}

function DiffFileHeaderRow({
	path,
	prevPath,
	additions,
	deletions,
	collapsed,
	onToggle,
	onOpenFile,
	onViewImage,
	imageStale = false,
	menu,
	showMenuButton = false,
	mark,
	disabled = false,
	...facts
}: DiffFileHeaderProps)
{
	const {name, dir} = splitPath(path);
	const menuButton = showMenuButton && menu !== undefined;
	const cluster = menuButton || mark !== undefined;
	const stale = mark?.status === "stale";
	const stats = <DiffStats additions={additions} deletions={deletions} />;
	const hasStats = additions > 0 || deletions > 0;
	const viewImage = onViewImage && <ViewImageButton onViewImage={onViewImage} stale={imageStale} />;
	const Chevron = collapsed || disabled ? ChevronRight : ChevronDown;
	const content = (
		<>
			<button
				type="button"
				{...(disabled
					?
						{
							"aria-disabled": true,
						}
					:
						{
							"aria-expanded": !collapsed,
							onClick: onToggle,
						})}
				className="flex h-8 w-full shrink-0 cursor-pointer select-none items-center gap-[4px] bg-surface-2 px-3 text-left font-sans not-aria-disabled:hover:bg-fill-ghost-hover aria-disabled:cursor-default"
			>
				<span
					aria-hidden="true"
					className={`flex size-4 shrink-0 items-center justify-center text-ink-muted${disabled ? " opacity-40" : ""}`}
				>
					<Chevron className="size-3.5" />
				</span>
				<LazyFileTypeIcon fileName={name} size="xs" className="text-ink-muted" />
				<Tooltip
					content={headerTooltip(
						{
							path,
							prevPath,
							facts,
							stale,
						},
					)}
					delay={150}
					multiline
					side="bottom"
				>
					<span className={`flex min-w-0 text-body ${nameInk(facts.status)}`}>
						<span dir="ltr" className="flex min-w-0 items-baseline gap-1 overflow-hidden whitespace-nowrap">
							<span className="max-w-full shrink-0 truncate">{name}</span>
							{dir && <span className="min-w-0 truncate text-footnote text-ink-muted">{dir}</span>}
						</span>
					</span>
				</Tooltip>
				{prevPath && (
					<span className="flex min-w-0 shrink-[9999] items-baseline gap-1 overflow-hidden whitespace-nowrap text-body text-ink-muted">
						<span className="min-w-0 truncate">Renamed from </span>
						<span className="min-w-0 truncate" title={prevPath}>
							{renamedFromLabel(path, prevPath)}
						</span>
					</span>
				)}
				{headerNotes(facts).map((note) => (
					<span key={note.key} className={note.srOnly ? "sr-only" : NOTE_CLASS}>
						{note.row}
					</span>
				))}
				{stale ? (
					// Upstream `go` (`ks`): the label wraps away inside the one-line clip when there's no room for it.
					<span className="flex h-[1lh] min-w-min grow shrink-[1e12] flex-row-reverse flex-wrap items-center justify-end gap-[4px] overflow-clip text-body">
						<span className="grid max-w-max min-w-0 grow basis-[8ch] grid-cols-[minmax(0,max-content)] text-muted-as-secondary">
							<span className="truncate">{VIEWED_STALE}</span>
						</span>
						{hasStats && <span className={`order-first ${STATS_WRAPPER_CLASS}`}>{stats}</span>}
					</span>
				) : (
					hasStats && <span className={STATS_WRAPPER_CLASS}>{stats}</span>
				)}
				{/* Upstream `go`: one w-control spacer per overlaid action, so the stats never slide under them.
				    `w-control` at data-size="xs" is 24px in the comfortable shell local runs under (20px at default density). */}
				{onViewImage && <span aria-hidden="true" data-size="xs" className="w-control shrink-0" />}
				{onOpenFile && (
					<span
						aria-hidden="true"
						data-size="xs"
						className={cluster ? "w-control shrink-0 @max-[15rem]/diff-file:hidden" : "w-control shrink-0"}
					/>
				)}
				{mark && <span aria-hidden="true" data-size="xs" className="w-control shrink-0" />}
				{menuButton && <span aria-hidden="true" data-size="xs" className="w-control shrink-0" />}
			</button>
			{cluster ? (
				// Upstream `jo`: `pointer-events-none absolute inset-0 flex items-center justify-end gap-[4px] px-md`.
				<span className="pointer-events-none absolute inset-0 flex items-center justify-end gap-[4px] px-3">
					{viewImage}
					{mark && <ViewedButton mark={mark} />}
					{onOpenFile && (
						<span
							className={`pointer-events-auto flex @max-[15rem]/diff-file:hidden ${HOVER_REVEAL_CLASS}`}
						>
							<OpenFileButton onOpenFile={onOpenFile} />
						</span>
					)}
					{menuButton && <MoreActionsButton menu={menu} />}
				</span>
			) : (
				// Upstream `pl` and `$s` outside the cluster: each in its own absolute wrapper at the inline end, with a
				// trailing spacer keeping View image clear of Open file.
				<>
					{viewImage && (
						<span className="pointer-events-none absolute inset-y-0 end-0 flex items-center gap-[4px] pe-3">
							{viewImage}
							{onOpenFile && <span aria-hidden="true" data-size="xs" className="w-control shrink-0" />}
						</span>
					)}
					{onOpenFile && (
						<span className="pointer-events-none absolute inset-y-0 end-0 flex items-center pe-3">
							<span className={`pointer-events-auto flex ${HOVER_REVEAL_CLASS}`}>
								<OpenFileButton onOpenFile={onOpenFile} />
							</span>
						</span>
					)}
				</>
			)}
		</>
	);
	const rootClass = "group/diff-file @container/diff-file relative";
	if (menu === undefined)
	{
		return (
			<div data-diff-file-header={path} className={rootClass}>
				{content}
			</div>
		);
	}
	// Upstream c44d00c7f: `ContextMenu.Trigger className="group/panel-subheader @container/diff-file relative"`.
	// Stopping the event here keeps the body's line menu (DiffContextMenu) from opening too.
	return (
		<ContextMenu>
			<ContextMenuTrigger
				render={<div data-diff-file-header={path} className={rootClass} />}
				onContextMenu={(event) =>
				{
					event.stopPropagation();
				}}
			>
				{content}
			</ContextMenuTrigger>
			<MenuContent popupProps={SUPPRESS_NATIVE_MENU_POPUP_PROPS}>{menu}</MenuContent>
		</ContextMenu>
	);
}

/** Upstream `Tn`'s WeakMap: each fileDiff's load, kept while pierre (or a remount) holds that fileDiff. */
const loadedFiles = new WeakMap<FileDiffMetadata, Promise<FileDiffLoadedFiles>>();

/**
 * Holds a file's place at pierre's own estimated height while its first draw waits for the highlighter, so no file
 * below counts as near the viewport. Upstream's CodeView (ca7ba268c) places every file by that estimate before drawing.
 */
function reserveHeightUntilDrawn(
	node: HTMLElement,
	instance: Parameters<NonNullable<FileDiffOptions<ReactNode, undefined>["onPostRender"]>>[1],
	phase: "mount" | "update" | "unmount",
): void
{
	if (!(instance instanceof VirtualizedFileDiff)) return;
	const drawn =
		phase === "unmount" || node.shadowRoot?.querySelector("[data-diffs-header], [data-error-wrapper]") != null;
	node.style.minHeight = drawn ? "" : `${instance.getVirtualizedHeight()}px`;
}

/**
 * One file of the Changes pane, rendered by `@pierre/diffs` (upstream
 * claude.ai/code's diff library) with the pane's options: classic `+`/`-`
 * indicators, wrapped lines, line-info hunk separators, and our own header
 * slotted in place of the library's. The library header stays enabled:
 * `disableFileHeader` would also drop the `header-custom` slot.
 */
export function DiffFile({
	patch,
	diffStyle = "unified",
	wordWrap = true,
	wordDiff = true,
	defaultCollapsed = false,
	collapsed: controlledCollapsed,
	onCollapsedChange,
	onOpenFile,
	onOpenFileAtLine,
	headerMenu,
	headerMenuButton = false,
	mark,
	annotations,
	onRequestChanges,
	loadFileSides,
	onLoaderGaveUp,
	expandUnchanged = false,
	onRendered,
	facts,
	selectedLines = null,
}: DiffFileProps)
{
	const fileDiff = useMemo(() => getSingularPatch(patch), [patch]);
	const loader = useRef(
		{
			loadFileSides,
			onLoaderGaveUp,
			onRendered,
			fileDiff,
			onRequestChanges,
			onOpenFileAtLine,
			diffStyle,
		},
	);
	loader.current =
	{
		loadFileSides,
		onLoaderGaveUp,
		onRendered,
		fileDiff,
		onRequestChanges,
		onOpenFileAtLine,
		diffStyle,
	};
	// Upstream `nf`/`Kt` drag state: the library's live range while a line-number drag is under way.
	const [drag, setDrag] = useState<SelectedLineRange | null>(null);
	const dragging = drag !== null;
	const gutterGuard = useRef<GutterAddGuard>(
		{
			current: null,
		},
	).current;
	// Upstream `Hn`: a safety net clearing the drag on any document pointerup/pointercancel.
	useEffect(() =>
	{
		if (!dragging) return undefined;
		const clear = () =>
		{
			setDrag(null);
		};
		document.addEventListener("pointercancel", clear);
		document.addEventListener("pointerup", clear);
		return () =>
		{
			document.removeEventListener("pointercancel", clear);
			document.removeEventListener("pointerup", clear);
		};
	}, [dragging]);
	const canLoad = loadFileSides !== undefined;
	// Upstream `Cn`/`Tn`: one load per fileDiff, so a remount (new metrics) doesn't read the file again.
	const loadDiffFiles = useMemo(() =>
	{
		if (!canLoad) return undefined;
		return async (target: FileDiffMetadata) =>
		{
			const cached = loadedFiles.get(target);
			if (cached !== undefined) return cached;
			const loading = loadOrGiveUp(
				async () =>
				{
					const current = loader.current;
					// A target this file no longer shows is stale, and the guard below keeps it from being reported.
					if (current.fileDiff !== target || current.loadFileSides === undefined) return "drifted";
					const sides = await current.loadFileSides();
					if (loader.current.fileDiff !== target) return "drifted";
					return toLoadedFiles(
						target,
						{
							path: target.name,
							oldPath: target.prevName,
						},
						sides,
					);
				},
				(reason) =>
				{
					if (loader.current.fileDiff === target) loader.current.onLoaderGaveUp?.(reason);
				},
			);
			loadedFiles.set(target, loading);
			return loading;
		};
	}, [canLoad]);
	const [uncontrolledCollapsed, setUncontrolledCollapsed] = useState(defaultCollapsed);
	const collapsed = controlledCollapsed ?? uncontrolledCollapsed;
	const toggle = () =>
	{
		setUncontrolledCollapsed(!collapsed);
		onCollapsedChange?.(!collapsed);
	};
	const resolvedTheme = useResolvedTheme();
	const codeThemes = useCodeThemes();
	const codeThemeBg = useCodeThemeBackground();
	const {codeFontSize} = useSettings().settings;
	const metrics = useMemo(() => changesDiffMetrics(codeFontSize), [codeFontSize]);

	const lineAnnotations = useMemo(
		() =>
			annotations?.map(({side, lineNumber, content}) => (
			{
				side,
				lineNumber,
				metadata: content,
			})),
		[annotations],
	);

	const commenting = onRequestChanges !== undefined;
	const opensAtLine = LINE_NUMBER_OPENS_FILE && onOpenFileAtLine !== undefined;
	const options = useMemo<FileDiffOptions<ReactNode, undefined>>(() =>
	{
		const drawRails = railsPostRender(commenting);
		return {
			theme: codeThemes,
			themeType: resolvedTheme,
			diffStyle,
			diffIndicators: "classic",
			overflow: wordWrap ? "wrap" : "scroll",
			hunkSeparators: "line-info",
			lineDiffType: wordDiff ? "word-alt" : "none",
			stickyHeader: true,
			collapsed,
			enableGutterUtility: commenting,
			enableLineSelection: commenting,
			// Upstream `pd` selectionStart / onLineSelectionChange / selectionEnd.
			onLineSelectionStart: (range) =>
			{
				gutterGuard.current = null;
				setDrag(range);
			},
			onLineSelectionChange: setDrag,
			onLineSelectionEnd: (range) =>
			{
				setDrag(null);
				if (range === null || !isMultiLine(range)) return;
				gutterGuard.current =
				{
					side: range.endSide ?? range.side ?? "additions",
					line: range.end,
				};
				const current = loader.current;
				const target = selectionTarget(current.fileDiff, range, current.diffStyle === "split");
				if (target !== null) current.onRequestChanges?.(target);
			},
			...(opensAtLine
				?
					{
						onLineNumberClick: (click) =>
						{
							const current = loader.current;
							const line = lineNumberOpenLine(current.fileDiff, click);
							if (line !== null) current.onOpenFileAtLine?.(line);
						},
					}
				: {}),
			// c44d00c7f Kt/qt: upstream always inlines gaps of up to 3 lines once the whole file is known.
			collapsedContextThreshold: 3,
			// The cds FileDiff gate (`Va`): expandUnchanged only for a diff that is whole or can be loaded.
			expandUnchanged: expandUnchanged && (!fileDiff.isPartial || loadDiffFiles !== undefined),
			...(loadDiffFiles === undefined
				? {}
				:
					{
						loadDiffFiles,
					}),
			// Upstream c44d00c7f `xn`: `se.draw(e)` (Q(wordDiff, !readOnly).draw), the partial diff's "Show more
			// lines" relabel (c91a5e4a6 o), then `Bn(e, fileDiff)` (c91a5e4a6 g), ending with the occurrence repaint `Ol(e)`.
			onPostRender: (node, instance, phase) =>
			{
				reserveHeightUntilDrawn(node, instance, phase);
				drawRails(node, instance, phase);
				if (phase === "unmount") return;
				if (fileDiff.isPartial) relabelTrailingSeparator(node, SHOW_MORE_LINES);
				adoptHunkHeadingCss(node);
				decorateHunkHeadings(node, fileDiff);
				requestOccurrenceRepaint(node);
				loader.current.onRendered?.();
			},
			unsafeCSS: diffsInjectedCss(
				{
					disableFileHeader: false,
					gutterUtility: commenting,
				},
			),
		};
	}, [
		fileDiff,
		codeThemes,
		resolvedTheme,
		diffStyle,
		wordWrap,
		wordDiff,
		collapsed,
		commenting,
		opensAtLine,
		gutterGuard,
		expandUnchanged,
		loadDiffFiles,
	]);
	// Upstream sets the Changes font from JS: the pane sits outside the CSS hook classes for Code font size.
	const style = useMemo<CSSProperties>(
		() => (
		{
			// Upstream ca9e46d28 Q: {...u(wordDiff), ...j(wordDiff).style}.
			...diffsHostStyle(wordDiff),
			"--cds-filediff-bg": codeThemeBg,
			// Upstream ca9e46d28 Q(wordDiff, !readOnly).style: the token clamp's host vars.
			...tokenClampHostStyle(wordDiff),
			...(wordWrap ? DIFFS_WRAP_STYLE : {}),
			...diffLineHeightStyle(metrics),
			...(codeFontSize === null
				? {}
				:
					{
						"--diffs-font-size": `${codeFontSize / 16}rem`,
					}),
		}),
		[codeThemeBg, wordDiff, wordWrap, metrics, codeFontSize],
	);

	// Pierre 1.6.2 reads `metrics` only when the instance is created, so a new lineHeight remounts (upstream ca817835b key).
	// Upstream's cds FileDiff (`Va`) puts the host style on a wrapping div; the vars inherit into the shadow root.
	// Upstream's diff body (`[data-diff-body-menu-trigger]`) clicks a separator's expand buttons from its label (`Xn`).
	return (
		// oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- a pointer shortcut for the separator's expand buttons, which pierre draws as its keyboard controls
		<div
			data-cds="FileDiff"
			dir="ltr"
			className={DIFFS_HOST_CLASS}
			style={style}
			onClick={(event) =>
			{
				expandSeparatorFromClick(event.nativeEvent);
			}}
		>
			<FileDiff<ReactNode>
				key={metrics.lineHeight}
				fileDiff={fileDiff}
				options={options}
				selectedLines={drag === null ? selectedLines : isMultiLine(drag) ? drag : null}
				metrics={metrics}
				disableWorkerPool
				{...(lineAnnotations === undefined
					? {}
					:
						{
							lineAnnotations,
							renderAnnotation: (annotation): ReactNode => annotation.metadata,
						})}
				{...(onRequestChanges === undefined
					? {}
					:
						{
							renderGutterUtility: (getHoveredLine) => (
								<AddCommentGutterButton
									getHoveredLine={getHoveredLine}
									onAddComment={(target) =>
									{
										// Upstream `pd` hoverAdd: clear the drag, swallow the click a drag just ended on, anchor.
										setDrag(null);
										if (shouldSwallowGutterAdd(gutterGuard, target)) return;
										const {side, line} = anchorSpan(
											fileDiff,
											target.line,
											target.line,
											target.side,
										);
										onRequestChanges(
											{
												side,
												line,
											},
										);
									}}
								/>
							),
						})}
				renderCustomHeader={(file) =>
				{
					const {added, removed} = countChanges(file);
					return (
						<DiffFileHeader
							path={file.name}
							prevPath={file.prevName}
							additions={added}
							deletions={removed}
							collapsed={collapsed}
							onToggle={toggle}
							onOpenFile={onOpenFile}
							menu={headerMenu}
							showMenuButton={headerMenuButton}
							mark={mark}
							{...facts}
						/>
					);
				}}
			/>
		</div>
	);
}
