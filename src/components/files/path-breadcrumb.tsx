import {Fragment, type ReactNode, type RefObject, useLayoutEffect, useRef, useState} from "react";
import {flushSync} from "react-dom";

import {type BreadcrumbCut, cutBreadcrumb} from "./breadcrumb-cut";
import {type BreadcrumbFolder, BreadcrumbFolderPopover} from "./breadcrumb-folder-popover";
import {type BreadcrumbMenuActions, BreadcrumbSegmentMenu} from "./breadcrumb-segment-menu";

const SEGMENT_CLASS =
	"rounded-sm px-0.75 bg-transparent border-0 text-start cursor-default focus-visible:outline-hidden focus-visible:shadow-focus hover:bg-fill-ghost-hover aria-expanded:bg-fill-ghost-selected";
const RULER_TEXT_CLASS = "shrink-0 before:content-[attr(data-text)]";

interface Segment
{
	label: string;
	/** The folder or file the segment stands for. */
	path: string;
	/** The path its tooltip and description show. */
	describedPath: string;
	/** The accessible name when the label is only "…". */
	spoken: string | undefined;
	isFile: boolean;
	folder: BreadcrumbFolder | null;
}

/** Replaces the cut run with one "…" segment that lists the run's first folder and, as upstream, describes the file. */
function collapseSegments(
	segments: readonly Segment[],
	cut: BreadcrumbCut | null,
	filePath: string,
): readonly Segment[]
{
	if (cut === null) return segments;
	const run = segments.slice(cut.from, cut.to);
	const [first] = run;
	if (first === undefined) return segments;
	return [
		...segments.slice(0, cut.from),
		{
			...first,
			label: "…",
			describedPath: filePath,
			spoken: run.map(({label}) => label).join("/"),
		},
		...segments.slice(cut.to),
	];
}

const widthOf = (element: Element) => element.getBoundingClientRect().width;

/**
 * Upstream's `A1`: measures the ruler's groups (the "…" first, then one per segment) against the row, on mount and on
 * every resize. A cut that removes the focused segment moves focus to the row's first button.
 */
function useBreadcrumbCut(
	rowRef: RefObject<HTMLElement | null>,
	rulerRef: RefObject<HTMLElement | null>,
	shownPath: string,
): BreadcrumbCut | null
{
	const [measured, setMeasured] = useState<
	{
		shownPath: string;
		cut: BreadcrumbCut | null;
	} | null>(null);
	useLayoutEffect(() =>
	{
		const row = rowRef.current;
		const ruler = rulerRef.current;
		if (row === null || ruler === null) return undefined;
		let lastKey: string | undefined;
		/** Returns the update to apply, or null when the cut is the one already drawn. */
		const measure = () =>
		{
			const [ellipsisWidth = 0, ...widths] = Array.from(ruler.children, widthOf);
			const cut = cutBreadcrumb(widths, ellipsisWidth, widthOf(row));
			const key = cut === null ? "" : `${cut.from}:${cut.to}`;
			if (key === lastKey) return null;
			lastKey = key;
			return () =>
			{
				setMeasured(
					{
						shownPath,
						cut,
					},
				);
			};
		};
		measure()?.();
		// SSR and a bare jsdom have no ResizeObserver.
		if (typeof ResizeObserver === "undefined") return undefined;
		const observer = new ResizeObserver(() =>
		{
			const update = measure();
			if (update === null) return;
			const focused = row.ownerDocument.activeElement;
			const holdsFocus = row.contains(focused) || row.querySelector('[aria-expanded="true"]') !== null;
			flushSync(update);
			if (holdsFocus && focused?.isConnected === false)
			{
				queueMicrotask(() => rowRef.current?.querySelector("button")?.focus());
			}
		});
		observer.observe(row);
		observer.observe(ruler);
		return () =>
		{
			observer.disconnect();
		};
	}, [rowRef, rulerRef, shownPath]);
	// A cut measured for another path would name the wrong segments.
	return measured?.shownPath === shownPath ? measured.cut : null;
}

function segmentContent({label, spoken, isFile, folder}: Segment): ReactNode
{
	if (isFile)
	{
		return (
			<span data-cds="FileName" translate="no" className="cds-file-name inline-flex whitespace-pre">
				<bdi className="cds-file-name-text text-ellipsis min-w-px shrink-[1e10] [direction:ltr]">{label}</bdi>
			</span>
		);
	}
	if (spoken === undefined || folder !== null) return label;
	// Plain text takes no accessible name, so the cut folders are read from hidden text.
	return (
		<>
			<span className="sr-only">{spoken}</span>
			<span aria-hidden="true" className="select-none">
				{label}
			</span>
		</>
	);
}

/**
 * Upstream's Files pane path (`h1`/`hu`): one segment per folder and one for the file. A segment inside the listable
 * working directory is a button opening its folder's popover (the file's own folder for the file); any other is plain
 * text. Either kind opens the path's file actions on a right-click. The visible row is absolutely positioned, so the invisible ruler under it, which holds no text nodes, sizes
 * the box and measures each segment. A path wider than the row loses its middle folders to one "…" segment.
 */
export function PathBreadcrumb({
	path,
	shownPath,
	sessionId,
	onOpenFile,
	menuActions,
}: {
	path: string;
	/** Relative to the session's working directory, or absolute outside it. */
	shownPath: string;
	/** The session whose working directory lists the folders. */
	sessionId: string | undefined;
	onOpenFile: BreadcrumbFolder["onOpenFile"] | undefined;
	menuActions: BreadcrumbMenuActions;
})
{
	const absolute = shownPath.startsWith("/");
	const labels = shownPath.split("/").filter((label) => label !== "");
	const base = path.slice(0, path.length - shownPath.length);
	const segments = labels.map((label, index): Segment =>
	{
		const isFile = index === labels.length - 1;
		const segmentPath = `${base}${absolute ? "/" : ""}${labels.slice(0, index + 1).join("/")}`;
		return {
			label,
			path: segmentPath,
			describedPath: segmentPath,
			spoken: undefined,
			isFile,
			folder:
				absolute || sessionId === undefined || onOpenFile === undefined
					? null
					:
						{
							sessionId,
							base,
							dir: labels.slice(0, isFile ? index : index + 1).join("/"),
							currentPath: path,
							onOpenFile,
						},
		};
	});
	const rowRef = useRef<HTMLSpanElement>(null);
	const rulerRef = useRef<HTMLSpanElement>(null);
	const cut = useBreadcrumbCut(rowRef, rulerRef, shownPath);
	const shownSegments = collapseSegments(segments, cut, path);
	return (
		<div className="text-body font-normal font-control text-primary flex min-w-0 -mx-0.75 flex-1">
			<span dir="ltr" className="relative -mx-1 -my-1 flex min-w-0 overflow-clip px-1 py-1 whitespace-pre">
				<span ref={rulerRef} aria-hidden="true" className="invisible flex shrink-0">
					<span className="absolute flex">
						<span data-text="…" className={`${RULER_TEXT_CLASS} px-0.75`} />
						<span data-text="/" className={RULER_TEXT_CLASS} />
					</span>
					{segments.map((segment, index) => (
						<span key={segment.path} className="flex shrink-0">
							{absolute && index === 0 && (
								<span data-text="/" className={`${RULER_TEXT_CLASS} ps-0.75`} />
							)}
							<span data-text={segment.label} className={`${RULER_TEXT_CLASS} px-0.75`} />
							{!segment.isFile && <span data-text="/" className={RULER_TEXT_CLASS} />}
						</span>
					))}
				</span>
				<span ref={rowRef} data-file-breadcrumb="" className="absolute inset-1 flex items-baseline">
					{absolute && shownSegments[0] === segments[0] && (
						<span className="shrink-0 ps-0.75 text-secondary">/</span>
					)}
					{shownSegments.map((segment) =>
					{
						const fileClass = cut === null ? "flex shrink-0" : "flex min-w-0";
						const seatClass = segment.isFile ? fileClass : "shrink-0 text-secondary";
						const content = segmentContent(segment);
						return (
							<Fragment key={`${segment.path}:${segment.label}`}>
								<BreadcrumbSegmentMenu
									path={segment.path}
									isDirectory={!segment.isFile}
									actions={menuActions}
								>
									{segment.folder === null ? (
										<span title={segment.describedPath} className={`px-0.75 ${seatClass}`}>
											{content}
										</span>
									) : (
										<BreadcrumbFolderPopover
											folder={segment.folder}
											segmentPath={segment.describedPath}
											spoken={segment.spoken}
											className={`${SEGMENT_CLASS} ${seatClass}`}
										>
											{content}
										</BreadcrumbFolderPopover>
									)}
								</BreadcrumbSegmentMenu>
								{!segment.isFile && (
									<span aria-hidden="true" className="shrink-0 text-secondary">
										/
									</span>
								)}
							</Fragment>
						);
					})}
				</span>
			</span>
		</div>
	);
}
