import {type ReactNode, useContext, useId, useMemo, useState} from "react";

import {useIsOverflowing} from "../hooks/use-is-overflowing";
import {shortenCwd} from "../lib/folder-row-names";
import type {FileRef} from "../lib/file-refs";
import type {SentFile} from "../lib/prompt-parts";
import {SENT_CARD_BODY_CLASS} from "./attachment-tile-classes";
import {FileRefsContext} from "./file-refs-context";
import {AttachmentFileContextMenu} from "./files/attachment-file-context-menu";
import {absoluteMentionPath, mentionPath} from "./files/mention-path";
import {Tooltip} from "./ui/tooltip";
import {fileRefActivationProps, useCheckedOpen, useDefaultAppOpen} from "./use-file-ref-link";

/** Upstream's compact MessageAttachments tile root: as wide as its content, 64px high at every density. */
const TILE_CLASS =
	"group/tile relative isolate h-[calc(4rem*var(--cds-rem-scale,1))] w-fit max-w-full min-w-0 shrink rounded-card outline-none focus-visible:shadow-focus select-text";

/** Upstream's compact Card: no hairline at rest, and the focus ring for a focused CardLink. */
const CARD_CLASS =
	"group/card relative isolate flex size-full flex-col rounded-card after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:content-[''] has-[[data-cds=CardLink]:focus-visible]:after:shadow-focus";

const CARD_FILL_CLASS = "cds-card-fill pointer-events-none absolute inset-0 -z-[1] m-0 rounded-[inherit] bg-fill-card";

/** Upstream's CardLink in a compact tile: it holds the name, and its after-layer takes clicks over the whole card. */
const CARD_LINK_CLASS =
	"flex min-w-0 max-w-full cursor-interactive outline-none after:absolute after:inset-0 after:rounded-card after:contain-paint after:content-['']";

const CONTENT_CLASS =
	"-m-pad-lg flex min-w-0 max-w-[calc(15rem*var(--cds-rem-scale,1))] flex-1 items-center gap-2.5 ps-2 pe-3";

const GLYPH_CLASS =
	"relative h-[calc(3rem*var(--cds-rem-scale,1))] w-[calc(2.375rem*var(--cds-rem-scale,1))] shrink-0 select-none";

const PAGE_BADGE_CLASS =
	"absolute inset-x-0 bottom-px inline-flex h-control-nested min-w-0 items-center justify-start ps-1.5 font-sans text-[length:calc(0.5625rem*var(--cds-rem-scale,1))] leading-[round(1.25em,1px)] font-medium font-badge text-secondary";

/** Upstream's badge that only names the glyph: a folder's kind, or an extension too long for the page. */
const HIDDEN_BADGE_CLASS = "absolute inset-x-0 top-1/2 bottom-0 overflow-clip rounded-sm [&>span]:opacity-0";

const FILE_NAME_CLASS = "cds-file-name inline-flex whitespace-pre";

const FILE_OUTLINE = "M5.5.5h27a5 5 0 0 1 5 5v37a5 5 0 0 1-5 5h-27a5 5 0 0 1-5-5v-37a5 5 0 0 1 5-5Z";
const FOLDER_OUTLINE =
	"M5.5 8.5h7.1c1.2 0 1.9.5 2.6 1.4l.9 1.2c.7.9 1.4 1.4 2.6 1.4h13.8a5 5 0 0 1 5 5v17a5 5 0 0 1-5 5h-27a5 5 0 0 1-5-5v-21a5 5 0 0 1 5-5Z";

const TEXT_SKETCH = "M6 7h26v2H6zM6 12h21v2H6zM6 17h25v2H6zM6 22h16v2H6zM6 27h23v2H6z";

/** Upstream's `or`: what the page glyph sketches, by extension. */
const SKETCHES: ReadonlyMap<string, string> = new Map(
	(
		[
			[TEXT_SKETCH, "txt text md log rtf tex"],
			[
				"M6 7h13v2H6zM10 12h17v2H10zM10 17h11v2H10zM14 22h14v2H14zM14 27h9v2H14z",
				"py js jsx mjs ts tsx go rs rb java kt swift c h cc cpp cs php sh sql r html css json jsonl xml yaml yml toml ipynb",
			],
			[
				"M6 7h26v5H6zM6 17h26v1H6zM6 22h26v1H6zM6 27h26v1H6zM6 7h1v21H6zM15 7h1v21h-1zM23 7h1v21h-1zM31 7h1v21h-1z",
				"csv tsv xls xlsx ods parquet",
			],
			["M6 7h15v3H6zM6 14h26v2H6zM6 19h26v2H6zM6 24h17v2H6z", "pdf doc docx odt epub"],
			[
				"M6 10h26v1H6zM6 25h26v1H6zM6 10h1v16H6zM31 10h1v16h-1zM10 14h11v2H10zM10 19h17v2H10z",
				"ppt pptx key odp",
			],
			["M8 15h2v6H8zM13 11h2v14h-2zM18 8h2v20h-2zM23 13h2v10h-2zM28 16h2v4h-2z", "mp3 wav m4a aac ogg flac"],
			["M6 27l8-11 5 6 4-4 9 9z", "png jpg jpeg gif webp heic svg"],
			["M14 10l12 8-12 8z", "mp4 mov m4v webm mkv avi"],
			["M6 7h26v4H6zM6 13h26v4H6zM6 19h26v4H6zM6 25h26v4H6z", "zip tar gz tgz 7z"],
		] as const
	).flatMap(([sketch, extensions]) => extensions.split(" ").map((extension) => [extension, sketch] as const)),
);

/** The longest extension upstream prints on the page glyph. */
const MAX_PAGE_BADGE_CHARS = 4;

/** A file saved by this app's composer upload, whose folder means nothing to the reader. */
const UPLOADED_FILE = /\/claude-code-plans\/attachments\/[^/]+$/;

/** Upstream `pa`: a name's extension, or "" for a name without one (`README`, `.gitignore`). */
function extensionOf(fileName: string): string
{
	return /[^/]\.([^\s./\\]{1,10})$/.exec(fileName)?.[1] ?? "";
}

/** Upstream `ei`: the name without the extension its badge already shows, unless what is left has another dot. */
function drawnFileName(fileName: string, extension: string): string
{
	if (extension === "" || extension.length > MAX_PAGE_BADGE_CHARS || !/^[ -~]*$/.test(extension)) return fileName;
	const stem = fileName.slice(0, -extension.length - 1);
	return /[./\\]/.test(stem) ? fileName : stem;
}

/** Upstream `ei`: a label's folder, all but its last two segments shortened to "…". */
function shortFolder(label: string): string | undefined
{
	return /^(.+)[\\/][^\\/]+[\\/]?$/.exec(label)?.[1]?.replace(/^.[^\\/]*[\\/].+(?=(?:[\\/][^\\/]+){2}$)/, "…");
}

/** Upstream `bE`: the page or folder drawing, with its sketch. */
function Glyph({outline, sketch}: {outline: string; sketch: string | undefined})
{
	return (
		<svg aria-hidden="true" viewBox="0 0 38 48" className="size-full">
			<path
				d={outline}
				className="fill-surface-popover stroke-alpha-3 forced-colors:fill-[Canvas] forced-colors:stroke-[CanvasText]"
			/>
			{sketch !== undefined && <path d={sketch} className="fill-alpha-2 forced-colors:fill-[GrayText]" />}
		</svg>
	);
}

/** Upstream's FileName: a cut name fades and keeps its extensions, and a tooltip above holds the whole name. */
function DrawnName({drawn, fileName}: {drawn: string; fileName: string})
{
	const [text, setText] = useState<HTMLElement | null>(null);
	const cut = useIsOverflowing(text, drawn);
	const end = /(?:\.[^\s.]{1,10}){1,2}$/.exec(drawn)?.[0];
	const fades = cut && end !== undefined;
	return (
		<Tooltip content={fileName} openWhen={() => cut} describeAnchor={false}>
			<span
				data-cds="FileName"
				aria-hidden="true"
				translate="no"
				className={`${FILE_NAME_CLASS} cds-file-name-lifted max-w-full text-body font-normal text-primary`}
			>
				<bdi
					ref={setText}
					data-file-tile-name=""
					data-cds-fades={fades ? "" : undefined}
					className="cds-file-name-text min-w-px shrink-[1e10] text-ellipsis [direction:ltr]"
				>
					{drawn}
				</bdi>
				{fades && <span data-cds-cut="end" data-end={end} className="cds-file-name-drawn shrink-0" />}
			</span>
		</Tooltip>
	);
}

/** A tile's second line when its label has a folder: the folder shortened, with the whole label in a tooltip below. */
function FolderCaption({folder, label}: {folder: string; label: string})
{
	const content = useMemo(() => <bdi>{label}</bdi>, [label]);
	return (
		<Tooltip content={content} side="bottom" describeAnchor={false}>
			<span className="flex min-w-0">
				<span
					data-cds="FileName"
					data-file-tile-caption=""
					aria-hidden="true"
					translate="no"
					className={`${FILE_NAME_CLASS} pointer-events-none text-caption font-normal text-secondary`}
				>
					<bdi className="cds-file-name-text min-w-px shrink-[1e10] text-ellipsis [direction:ltr]">
						{folder}
					</bdi>
				</span>
			</span>
		</Tooltip>
	);
}

/** The tile's CardLink: click opens the file in the Files pane, ⌘/Ctrl-click with its default app inside the cwd. */
function FileCardLink({
	path,
	sessionId,
	open,
	describedBy,
	children,
}: {
	path: string;
	sessionId: string;
	open: (ref: FileRef) => void;
	describedBy: string | undefined;
	children: ReactNode;
})
{
	const checkedOpen = useCheckedOpen(sessionId, open);
	const openDefaultApp = useDefaultAppOpen();
	return (
		<span
			{...fileRefActivationProps(
				{
					path,
				},
				(ref, element) => void checkedOpen(ref, element),
				openDefaultApp,
			)}
			data-cds="CardLink"
			aria-describedby={describedBy}
			className={CARD_LINK_CLASS}
		>
			{children}
		</span>
	);
}

/**
 * Upstream's sent file (`pa` over the compact cds MessageAttachments.File): a 64px tile with a page or folder drawing,
 * the name and its folder. The hidden name is the path from the session root or home, since the drawn lines shorten it.
 * Inside a {@link FileRefsContext} a file opens on click, a folder never does, and both have a file actions menu.
 * A PDF sent without a path has neither.
 */
export function SentFileTile({file: {path, fileName, isDirectory}}: {file: SentFile})
{
	const context = useContext(FileRefsContext);
	const cwd = context?.cwd;
	const badgeId = useId();
	const absolutePath = context === null || path === null ? null : absoluteMentionPath(path, cwd);
	const openPath = isDirectory ? null : absolutePath;
	const label = path === null ? fileName : shortenCwd(mentionPath(path, cwd));
	const isUpload = path !== null && UPLOADED_FILE.test(path);
	const namedExtension = isDirectory ? "" : extensionOf(fileName);
	const extension = path === null ? "pdf" : namedExtension;
	const badge = isDirectory ? "Folder" : extension.toUpperCase();
	const onPage = !isDirectory && extension.length <= MAX_PAGE_BADGE_CHARS;
	const fallbackSketch = extension === "" || !onPage ? TEXT_SKETCH : undefined;
	const sketch = SKETCHES.get(extension.toLowerCase()) ?? fallbackSketch;
	const folder = isUpload ? undefined : shortFolder(label);
	const spokenName = <span className="sr-only select-none">{isUpload ? fileName : label}</span>;
	const drawnName = (
		<DrawnName
			drawn={isDirectory || path === null ? fileName : drawnFileName(fileName, extension)}
			fileName={fileName}
		/>
	);
	const tile = (
		<div tabIndex={-1} data-cds="MessageAttachmentsFile" data-variant="compact" className={TILE_CLASS}>
			<div data-cds="Card" className={CARD_CLASS}>
				<span
					aria-hidden="true"
					className={
						openPath === null ? CARD_FILL_CLASS : `${CARD_FILL_CLASS} group-hover/card:bg-fill-card-hover`
					}
				/>
				<div data-cds-card-body="" className={SENT_CARD_BODY_CLASS}>
					{openPath === null && spokenName}
					<div data-cds-tile-content="" className={CONTENT_CLASS}>
						<span className={GLYPH_CLASS}>
							<Glyph
								outline={isDirectory ? FOLDER_OUTLINE : FILE_OUTLINE}
								sketch={isDirectory ? undefined : sketch}
							/>
							{badge !== "" && (
								<span
									id={badgeId}
									data-cds="Badge"
									data-size="xs"
									className={onPage ? PAGE_BADGE_CLASS : HIDDEN_BADGE_CLASS}
								>
									<span className="min-w-0 overflow-x-clip text-ellipsis whitespace-nowrap">
										<bdi>{badge}</bdi>
									</span>
								</span>
							)}
						</span>
						<div className="flex min-w-0 flex-col items-start">
							{context === null || openPath === null ? (
								drawnName
							) : (
								<FileCardLink
									path={openPath}
									sessionId={context.sessionId}
									open={context.open}
									describedBy={badge === "" ? undefined : badgeId}
								>
									{drawnName}
									{spokenName}
								</FileCardLink>
							)}
							<span className="flex min-h-[1lh] max-w-full items-center gap-1 text-caption font-normal text-secondary">
								{folder === undefined ? (
									<span data-file-tile-caption="" dir="auto" className="min-w-0 truncate">
										{isDirectory ? "Folder" : "File"}
									</span>
								) : (
									<FolderCaption folder={folder} label={label} />
								)}
							</span>
						</div>
					</div>
				</div>
			</div>
			{isUpload && <span className="sr-only select-none">{label}</span>}
		</div>
	);
	if (context === null || absolutePath === null) return tile;
	return (
		<AttachmentFileContextMenu
			path={absolutePath}
			isDirectory={isDirectory}
			cwd={cwd}
			sessionId={context.sessionId}
		>
			{tile}
		</AttachmentFileContextMenu>
	);
}
