import {useQuery, useQueryClient} from "@tanstack/react-query";
import {type ComponentProps, type KeyboardEvent, type ReactNode, useLayoutEffect, useRef, useState} from "react";

import {type SessionFilesEntry, sessionFilesQueryOptions} from "../../lib/api/session-files";
import {FileTypeIcon} from "../file-type-icon";
import {RetryButton} from "../retry-button";
import {useSettings} from "../settings-context";
import {DisclosureCaret} from "../ui/disclosure-caret";
import {inlineEndSide} from "../ui/menu-anchor";
import {POPOVER_SCROLL_BODY_CLASS, PopoverContent, PopoverRoot, PopoverTrigger} from "../ui/popover";
import {FORCED_COLORS_BORDER_CLASS} from "../ui/popover-surface";
import {Skeleton, SkeletonGroup} from "../ui/skeleton";
import {Tooltip} from "../ui/tooltip";

const MAX_ENTRIES = 200;
const LIST_FAILED = "Couldn’t list this folder";
const SKELETON_ROWS = 6;

const POPUP_CLASS = `min-w-0 grow draggable-none max-w-[320px] bg-surface-popover shadow-panel ${FORCED_COLORS_BORDER_CLASS} text-body font-normal text-primary outline-none focus-visible:outline-hidden rounded-dialog epitaxy-root break-words w-72 max-h-[min(24rem,var(--available-height))]`;
const ROW_CLASS =
	"flex items-center gap-1 h-control text-body text-start w-full select-none focus-visible:outline-hidden rounded focus-visible:shadow-focus";
const IDLE_ROW_CLASS = `${ROW_CLASS} bg-alpha-0 text-primary hover:bg-fill-ghost-hover data-[pressed]:bg-fill-ghost-hover`;
const CURRENT_ROW_CLASS = `${ROW_CLASS} bg-fill-control hover:bg-fill-control text-primary current-nav-row forced-colors:relative`;
/** Upstream's compact tree notes: a loading or failed subfolder, and the entries over the cap. */
const NOTE_ROW_CLASS = "flex items-center h-control text-footnote text-secondary";

/** Upstream's compact tree indent: 8px, then half a 16px caret plus the 4px row gap per level. */
function indent(depth: number)
{
	return {
		paddingInlineStart: 8 + depth * 12,
		paddingInlineEnd: 8,
	};
}

/** The folder a breadcrumb segment lists, and how its rows open files. */
export interface BreadcrumbFolder
{
	sessionId: string;
	/** The session's working directory with a trailing slash; listed paths are relative to it. */
	base: string;
	/** Relative to `base`; "" for the working directory itself. */
	dir: string;
	/** The open file, whose row is marked current and focused first. */
	currentPath: string;
	/** `pin` keeps the tab, as a keyboard click does. */
	onOpenFile: (
		path: string,
		options:
		{
			pin: boolean;
		},
	) => void;
}

function useFolderQueryOptions({sessionId, dir}: BreadcrumbFolder)
{
	const {settings} = useSettings();
	return sessionFilesQueryOptions(
		sessionId,
		{
			dir,
			query: "",
			hideIgnored: settings.filesHideIgnored,
		},
	);
}

/** Lists the folder ahead of its popover. As upstream, a folder that failed to list waits for the popover's own fetch. */
function usePrefetchFolder(folder: BreadcrumbFolder): () => void
{
	const queryClient = useQueryClient();
	const options = useFolderQueryOptions(folder);
	return () =>
	{
		if (queryClient.getQueryState(options.queryKey)?.status === "error") return;
		// The popover shows a failed listing itself.
		queryClient.query(options).catch(() => {});
	};
}

function useFolderListing(folder: BreadcrumbFolder)
{
	const query = useQuery(useFolderQueryOptions(folder));
	const entries = query.data?.kind === "listing" ? query.data.entries : undefined;
	return {
		query,
		entries,
		failed: query.isError || (query.data !== undefined && entries === undefined),
	};
}

const rowDepth = (row: HTMLElement) => Number(row.dataset["folderTreeRow"]);

/** The row a key moves focus to; undefined when it moves nowhere. */
function rowForKey(key: string, rows: readonly HTMLElement[], row: HTMLElement): HTMLElement | undefined
{
	const index = rows.indexOf(row);
	const next = rows[index + 1];
	switch (key)
	{
		case "ArrowDown":
			return next;
		case "ArrowUp":
			return rows[index - 1];
		case "Home":
			return rows[0];
		case "End":
			return rows.at(-1);
		case "ArrowRight":
			return next !== undefined && rowDepth(next) > rowDepth(row) ? next : undefined;
		case "ArrowLeft":
			return rows.slice(0, index).findLast((candidate) => rowDepth(candidate) < rowDepth(row));
		default:
		{
			const letter = key.toLowerCase();
			return [...rows.slice(index + 1), ...rows.slice(0, index + 1)].find((candidate) =>
				candidate.querySelector("bdi")?.textContent.toLowerCase().startsWith(letter),
			);
		}
	}
}

const ROW_KEYS: ReadonlySet<string> = new Set(["ArrowDown", "ArrowUp", "Home", "End", "ArrowRight", "ArrowLeft"]);
const MIRRORED_KEYS: Readonly<Record<string, string>> =
{
	ArrowLeft: "ArrowRight",
	ArrowRight: "ArrowLeft",
};

/**
 * Upstream's compact tree keys (`N`): Up/Down/Home/End move, Right expands a folder or enters it, Left collapses it or
 * goes to the parent, and a character jumps to the next name it starts. Right-to-left pages swap Left and Right.
 */
function onRowKeyDown(event: KeyboardEvent<HTMLButtonElement>): void
{
	if (event.altKey || event.ctrlKey || event.metaKey) return;
	const typed = event.key.length === 1 && event.key !== " ";
	if (!typed && !ROW_KEYS.has(event.key)) return;
	event.preventDefault();
	const row = event.currentTarget;
	const key = inlineEndSide() === "left" ? (MIRRORED_KEYS[event.key] ?? event.key) : event.key;
	const expanded = row.getAttribute("aria-expanded");
	if ((key === "ArrowRight" && expanded === "false") || (key === "ArrowLeft" && expanded === "true"))
	{
		row.click();
		return;
	}
	const tree = row.closest("[data-folder-tree]");
	if (tree === null) throw new Error("folder tree row outside its tree");
	const target = rowForKey(key, [...tree.querySelectorAll<HTMLElement>("[data-folder-tree-row]")], row);
	target?.focus();
	target?.scrollIntoView(
		{
			block: "nearest",
		},
	);
}

/** Whether a file row's name is clipped, the only case its full-name tooltip opens. */
function nameClipped(row: HTMLElement): boolean
{
	const name = row.querySelector("bdi");
	return name !== null && name.scrollWidth > name.clientWidth;
}

function FolderRow({folder, name, depth}: {folder: BreadcrumbFolder; name: string; depth: number})
{
	const [expanded, setExpanded] = useState(false);
	return (
		<>
			<button
				type="button"
				data-folder-tree-row={depth}
				aria-label={`${expanded ? "Collapse" : "Expand"} folder ${name}`}
				aria-expanded={expanded}
				onClick={() =>
				{
					setExpanded(!expanded);
				}}
				onKeyDown={onRowKeyDown}
				className={IDLE_ROW_CLASS}
				style={indent(depth)}
			>
				<span className="shrink-0 text-secondary">
					<DisclosureCaret open={expanded} customSize={16} />
				</span>
				<bdi className="truncate">{name}</bdi>
			</button>
			{expanded && <Subfolder folder={folder} depth={depth + 1} />}
		</>
	);
}

function Subfolder({folder, depth}: {folder: BreadcrumbFolder; depth: number})
{
	const {entries, failed} = useFolderListing(folder);
	if (entries !== undefined) return <EntryRows folder={folder} entries={entries} depth={depth} />;
	return (
		<div className={NOTE_ROW_CLASS} style={indent(depth)}>
			{failed ? LIST_FAILED : "..."}
		</div>
	);
}

function EntryRows({
	folder,
	entries,
	depth,
}: {
	folder: BreadcrumbFolder;
	entries: readonly SessionFilesEntry[];
	depth: number;
})
{
	const hidden = Math.max(0, entries.length - MAX_ENTRIES);
	return (
		<>
			{entries.slice(0, MAX_ENTRIES).map((entry) =>
			{
				if (entry.isDirectory)
				{
					return (
						<FolderRow
							key={entry.relPath}
							folder={
							{
								...folder,
								dir: entry.relPath,
							}}
							name={entry.name}
							depth={depth}
						/>
					);
				}
				const path = `${folder.base}${entry.relPath}`;
				const current = path === folder.currentPath;
				return (
					<Tooltip
						key={entry.relPath}
						content={entry.name}
						openWhen={nameClipped}
						side={inlineEndSide()}
						multiline
						maxWidth="max-w-[320px] [overflow-wrap:anywhere]"
						describeAnchor={false}
					>
						<button
							type="button"
							data-folder-tree-row={depth}
							aria-current={current ? "true" : undefined}
							onClick={(event) =>
							{
								folder.onOpenFile(
									path,
									{
										pin: event.detail === 0,
									},
								);
							}}
							onKeyDown={onRowKeyDown}
							className={current ? CURRENT_ROW_CLASS : IDLE_ROW_CLASS}
							style={indent(depth)}
						>
							<span className="shrink-0 text-primary">
								<FileTypeIcon fileName={entry.name} size="sm" />
							</span>
							<bdi className="truncate">{entry.name}</bdi>
						</button>
					</Tooltip>
				);
			})}
			{hidden > 0 && (
				<div className={NOTE_ROW_CLASS} style={indent(depth)}>
					{hidden === 1 ? "1 more item not shown" : `${hidden} more items not shown`}
				</div>
			)}
		</>
	);
}

/** Upstream's initial focus: the open file's row, else the first row. */
function focusInitialRow(container: HTMLElement): void
{
	const row =
		container.querySelector<HTMLElement>('[data-folder-tree-row][aria-current="true"]') ??
		container.querySelector<HTMLElement>("[data-folder-tree-row]");
	row?.focus();
}

function FolderTree({folder, entries}: {folder: BreadcrumbFolder; entries: readonly SessionFilesEntry[]})
{
	const treeRef = useRef<HTMLDivElement>(null);
	// A listing that lands once the popup already has focus takes it over; one that lands sooner gets it from the
	// popup's own onFocus.
	useLayoutEffect(() =>
	{
		const tree = treeRef.current;
		if (tree?.closest('[data-cds="Popover"]')?.contains(document.activeElement) === true) focusInitialRow(tree);
	}, []);
	return (
		<div ref={treeRef} data-folder-tree="" className="flex flex-col">
			<EntryRows folder={folder} entries={entries} depth={0} />
		</div>
	);
}

function FolderNote({children}: {children: ReactNode})
{
	return <p className="flex items-center h-control px-md text-footnote text-secondary">{children}</p>;
}

function FolderListing({folder}: {folder: BreadcrumbFolder})
{
	const {query, entries, failed} = useFolderListing(folder);
	const retrying = entries === undefined && query.isFetching && query.errorUpdateCount > 0;
	if (failed || retrying)
	{
		return (
			<div className="flex flex-wrap items-center justify-between pe-xs">
				<FolderNote>{LIST_FAILED}</FolderNote>
				<RetryButton
					size="sm"
					busy={query.isFetching}
					busyLabel="Listing this folder"
					failedLabel={LIST_FAILED}
					onRetry={async () => (await query.refetch()).isError}
				/>
			</div>
		);
	}
	if (entries === undefined)
	{
		return (
			<SkeletonGroup hold="delayed" status>
				{Array.from(
					{
						length: SKELETON_ROWS,
					},
					(_, row) => (
						<div key={row} data-skeleton-row="" className="flex h-control items-center gap-1 px-xs">
							<Skeleton decorative className="size-4 shrink-0" />
							<Skeleton decorative className="h-4 w-28" />
						</div>
					),
				)}
			</SkeletonGroup>
		);
	}
	if (entries.length === 0) return <FolderNote>Empty folder</FolderNote>;
	return <FolderTree folder={folder} entries={entries} />;
}

/**
 * Upstream's breadcrumb segment (`bv`): a button whose popover, "Files in {folder}", lists the segment's folder as a
 * compact tree. Its tooltip shows the segment's full path while the popover is closed. ArrowDown opens the popover and
 * ArrowLeft/ArrowRight move to the neighbouring segment; past either end the key is the row toolbar's, which also keeps
 * the row's one tab stop. Hovering or focusing the segment lists its folder early. Other props, such as a context
 * menu's, go to the button.
 */
export function BreadcrumbFolderPopover({
	folder,
	segmentPath,
	spoken,
	children,
	...triggerProps
}: Omit<ComponentProps<typeof PopoverTrigger>, "onKeyDown" | "onFocus" | "onPointerEnter"> &
{
	folder: BreadcrumbFolder;
	segmentPath: string;
	/** The accessible name when the visible label is only "…". */
	spoken: string | undefined;
})
{
	const [open, setOpen] = useState(false);
	const popupRef = useRef<HTMLDivElement>(null);
	const prefetchFolder = usePrefetchFolder(folder);
	const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) =>
	{
		if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
		if (event.key === "ArrowDown")
		{
			event.preventDefault();
			setOpen(true);
			return;
		}
		if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
		const row = event.currentTarget.closest("[data-file-breadcrumb]");
		const segments = [...(row?.querySelectorAll<HTMLElement>("[data-breadcrumb-segment]") ?? [])];
		const neighbour = segments[segments.indexOf(event.currentTarget) + (event.key === "ArrowRight" ? 1 : -1)];
		if (neighbour === undefined) return;
		event.preventDefault();
		neighbour.focus();
	};
	const folderPath = `${folder.base}${folder.dir}`.replace(/\/$/, "");
	return (
		<PopoverRoot open={open} onOpenChange={setOpen}>
			<Tooltip content={segmentPath} describeAnchor={false} suppressAfterPopup>
				<PopoverTrigger
					{...triggerProps}
					type="button"
					data-breadcrumb-segment=""
					aria-label={spoken}
					aria-description={segmentPath}
					onKeyDown={onKeyDown}
					onFocus={prefetchFolder}
					onPointerEnter={prefetchFolder}
				>
					{children}
				</PopoverTrigger>
			</Tooltip>
			<PopoverContent
				side="bottom"
				align="start"
				ariaLabel={`Files in ${folderPath.slice(folderPath.lastIndexOf("/") + 1)}`}
				className={POPUP_CLASS}
				popupRef={popupRef}
				initialFocus={popupRef}
				onFocus={(event) =>
				{
					if (event.target === event.currentTarget) focusInitialRow(event.currentTarget);
				}}
			>
				<div tabIndex={-1} className={`${POPOVER_SCROLL_BODY_CLASS} p-sm`}>
					<FolderListing
						folder={
						{
							...folder,
							onOpenFile: (path, options) =>
							{
								setOpen(false);
								folder.onOpenFile(path, options);
							},
						}}
					/>
				</div>
			</PopoverContent>
		</PopoverRoot>
	);
}
