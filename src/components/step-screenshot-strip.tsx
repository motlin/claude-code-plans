import {PreviewCard} from "@base-ui/react/preview-card";
import {lazy, type MouseEvent, type ReactNode, Suspense, useId, useRef, useState} from "react";

import {useImageFailed} from "../hooks/use-image-failed";
import type {ToolResultImage} from "../lib/session-utils";
import {FailedImageNotice} from "./failed-image-notice";
import {ImageContextMenu} from "./image-context-menu";
import {Icon} from "./ui/icon";
import {useLayerClass} from "./ui/layer-depth";

const ImageViewer = lazy(async () =>
	import("./image-viewer").then((module) => (
	{
		default: module.ImageViewer,
	})),
);

function imageSrc(image: ToolResultImage): string
{
	return `data:${image.mimeType};base64,${image.data}`;
}

interface Viewing
{
	index: number;
	/** The row holding the opener, whose toggle takes focus if the opener is gone on close. */
	row: Element | null;
}

/**
 * The lightbox over a set of screenshots (upstream `cu`): every image, opened
 * at the clicked one and flying between each image and its thumbnail
 * (`originEl`), each slide captioned with its step label ("Screenshot" when it
 * has none). If focus fell to the body by the time it closes, the nearest row
 * toggle takes it (`a8`).
 */
function useScreenshotViewer(
	images: readonly ToolResultImage[],
	captions: readonly (string | undefined)[],
	originEl: (index: number) => HTMLImageElement | null,
):
{
	viewerOpen: boolean;
	open: (index: number, opener: HTMLElement) => void;
	viewer: ReactNode;
}
{
	const [viewing, setViewing] = useState<Viewing | null>(null);
	const open = (index: number, opener: HTMLElement) =>
	{
		setViewing(
			{
				index,
				row: opener.closest("[data-turn-status]"),
			},
		);
	};
	const viewer =
		viewing === null ? null : (
			<Suspense fallback={null}>
				<ImageViewer
					images={images.map((image, index) => (
					{
						key: String(index),
						src: imageSrc(image),
						label: captions[index] ?? "Screenshot",
					}))}
					captions={captions}
					index={viewing.index}
					originEl={originEl}
					fallbackFocus={() =>
						viewing.row?.isConnected === true
							? viewing.row.querySelector<HTMLElement>("button[aria-expanded]")
							: null
					}
					onIndexChange={(index) =>
					{
						setViewing(
							{
								...viewing,
								index,
							},
						);
					}}
					onClose={() =>
					{
						setViewing(null);
					}}
				/>
			</Suspense>
		);
	return {
		viewerOpen: viewing !== null,
		open,
		viewer,
	};
}

/** Upstream shows at most this many thumbnails on desktop (shared-13 `dN`). */
const VISIBLE_SHOTS = 3;

const THUMB_CLASS =
	"h-6 max-w-11 shrink-0 cursor-zoom-in overflow-hidden rounded-sm border-[0.5px] border-strong shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-fill-accent";

export interface StepScreenshotStripProps
{
	/** The strip's images, in step order. */
	shots: readonly ToolResultImage[];
	/** Each shot's step label (its accessible description), aligned with `shots`. */
	captions: readonly (string | undefined)[];
	/** Group-wide index of the first shot, so a step strip keeps the group's numbering. */
	from?: number;
	/** Group-wide image count; defaults to `from + shots.length`. */
	total?: number;
	/** Lazy-load the images (step rows inside an expanded group). */
	lazy?: boolean;
	/** A viewer is showing; thumbnails then open no preview card. */
	viewerOpen?: boolean;
	/** Told the clicked shot's group-wide index as the strip opens its viewer there. */
	onOpen?: (index: number) => void;
}

/**
 * The 24px screenshot thumbnail strip at the end of a tool-group or step row
 * (upstream shared-13 `UL`/`Dz`, size "sm"): the last three shots behind a
 * `+N` counter, collapsing to the last shot plus `+{N-1}` at phone width.
 */
export function StepScreenshotStrip({
	shots,
	captions,
	from = 0,
	total = from + shots.length,
	lazy = false,
	viewerOpen = false,
	onOpen,
}: StepScreenshotStripProps)
{
	const id = useId();
	const thumbsRef = useRef<HTMLDivElement>(null);
	const count = shots.length;
	const firstVisible = Math.max(0, count - VISIBLE_SHOTS);
	const viewer = useScreenshotViewer(
		shots,
		captions,
		(index) => thumbsRef.current?.querySelectorAll("img")[index - firstVisible] ?? null,
	);
	const lastIndex = count - 1;

	return (
		<div className="flex h-6 shrink-0 items-center gap-2 my-[calc((1lh_-_--spacing(6))_/_2)]">
			{firstVisible > 0 && (
				<span aria-hidden className="tabular-nums text-ink-muted max-sm:hidden">
					+{firstVisible}
				</span>
			)}
			{lastIndex > 0 && (
				<span aria-hidden className="tabular-nums text-ink-muted sm:hidden">
					+{lastIndex}
				</span>
			)}
			<div ref={thumbsRef} className="flex h-6 items-center gap-1">
				{shots.slice(firstVisible).map((shot, offset) =>
				{
					const index = firstVisible + offset;
					const groupIndex = from + index;
					const caption = captions[index];
					const descriptionId = `${id}-${index}`;
					return (
						<div key={index} className={index === lastIndex ? "contents" : "contents max-sm:hidden"}>
							<Thumbnail
								shot={shot}
								caption={caption}
								descriptionId={descriptionId}
								groupIndex={groupIndex}
								total={total}
								lazy={lazy}
								viewerOpen={viewerOpen || viewer.viewerOpen}
								onOpen={(index, opener) =>
								{
									viewer.open(index - from, opener);
									onOpen?.(index);
								}}
							/>
							{caption !== undefined && (
								<span id={descriptionId} className="sr-only select-none" data-find-omitted="">
									{caption}
								</span>
							)}
						</div>
					);
				})}
			</div>
			{viewer.viewer}
		</div>
	);
}

/** Upstream's PreviewCard `delay: 150`. */
const PREVIEW_DELAY_MS = 150;

const PREVIEW_POPUP_CLASS =
	"flex flex-col gap-1 overflow-hidden rounded-r7 bg-surface-3 p-0 shadow-[var(--menu-shadow)] outline-none w-[min(20rem,100vw-2rem)]";

interface ThumbnailProps
{
	shot: ToolResultImage;
	caption: string | undefined;
	descriptionId: string;
	groupIndex: number;
	total: number;
	lazy: boolean;
	viewerOpen: boolean;
	onOpen: (index: number, opener: HTMLElement) => void;
}

/**
 * One strip thumbnail. Hover or keyboard focus opens upstream's preview card
 * above it (side top, align end): the image over a caption and "N of M"
 * footer. The card ignores the pointer (upstream `hoverable: false`), so it
 * closes as the pointer leaves the thumbnail, and stays shut while the viewer
 * is open. Upstream leaves a failed thumbnail as a collapsed button; ours is an
 * image glyph in a 24px box that names itself unavailable and opens nothing.
 */
function Thumbnail({shot, caption, descriptionId, groupIndex, total, lazy, viewerOpen, onOpen}: ThumbnailProps)
{
	const layer = useLayerClass("popover");
	const [previewOpen, setPreviewOpen] = useState(false);
	const src = imageSrc(shot);
	const {failed, ref, onError} = useImageFailed(src);
	const label = total === 1 ? "Screenshot" : `Screenshot ${groupIndex + 1} of ${total}`;
	const describedBy = caption === undefined ? undefined : descriptionId;
	const handleClick = (event: MouseEvent<HTMLButtonElement>) =>
	{
		event.stopPropagation();
		onOpen(groupIndex, event.currentTarget);
	};
	if (failed)
	{
		return (
			<span
				role="img"
				aria-label={`${label}, image unavailable`}
				aria-describedby={describedBy}
				className="flex size-6 shrink-0 items-center justify-center rounded-sm border-[0.5px] border-strong text-ink-muted shadow-md"
			>
				<Icon name="Image" size="xs" />
				{/* Keeps this shot's place among the strip's images, which the viewer finds its thumbnails by. */}
				<img alt="" src={src} className="hidden" />
			</span>
		);
	}
	return (
		<PreviewCard.Root open={previewOpen && !viewerOpen} onOpenChange={setPreviewOpen}>
			{/* Upstream cb6930dae `uo`: the thumbnail opens the image menu, not the tool row's. */}
			<ImageContextMenu src={src}>
				<PreviewCard.Trigger
					// The image menu would otherwise drop the thumbnail out of the tab order.
					tabIndex={0}
					delay={PREVIEW_DELAY_MS}
					closeDelay={0}
					render={
						<button
							type="button"
							aria-label={label}
							aria-describedby={describedBy}
							className={THUMB_CLASS}
							onClick={handleClick}
						/>
					}
				>
					<img
						ref={ref}
						alt=""
						onError={onError}
						className="h-full w-auto max-w-full object-cover object-left-top"
						src={src}
						{...(lazy
							?
								{
									loading: "lazy",
									decoding: "async",
								}
							: {})}
					/>
				</PreviewCard.Trigger>
			</ImageContextMenu>
			<PreviewCard.Portal>
				<PreviewCard.Positioner side="top" align="end" className={`pointer-events-none ${layer}`}>
					<PreviewCard.Popup data-screenshot-preview="" className={PREVIEW_POPUP_CLASS}>
						<div className="overflow-hidden rounded-[inherit]">
							<img
								alt=""
								className="max-h-60 w-full bg-[color-mix(in_srgb,var(--color-ink)_5%,transparent)] object-contain"
								src={src}
							/>
						</div>
						<div className="flex items-baseline gap-2 px-3 py-2 text-footnote">
							<bdi className="min-w-0 flex-1 truncate text-primary">{caption ?? "Screenshot"}</bdi>
							{total > 1 && (
								<span className="shrink-0 tabular-nums text-ink-muted">
									{groupIndex + 1} of {total}
								</span>
							)}
						</div>
					</PreviewCard.Popup>
				</PreviewCard.Positioner>
			</PreviewCard.Portal>
		</PreviewCard.Root>
	);
}

/**
 * One full-size screenshot, opening the viewer. Upstream (`pd`) leaves a failed one as a broken image; ours takes the
 * sent image's failed tile: 120px square, out of the tab order and opening nothing. The image stays in the tile,
 * unseen, to name it and to keep its place among the images the viewer flies from.
 */
function StepScreenshot({src, label, onOpen}: {src: string; label: string; onOpen: (opener: HTMLElement) => void})
{
	const {failed, ref, onError} = useImageFailed(src);
	return (
		<ImageContextMenu src={src}>
			{failed ? (
				<span className="relative block size-[120px] overflow-hidden rounded-card-xs border bg-surface-3 shadow-field-drop">
					<img alt={label} className="absolute inset-0 opacity-0" src={src} />
					<FailedImageNotice />
				</span>
			) : (
				<button
					type="button"
					tabIndex={0}
					aria-label="View screenshot"
					className="max-w-full cursor-zoom-in focus-visible:outline-hidden hide-focus-ring focus-visible:ring-focus rounded-sm"
					onClick={(event) =>
					{
						onOpen(event.currentTarget);
					}}
				>
					<img
						ref={ref}
						alt=""
						onError={onError}
						className="max-w-full max-h-[360px] w-auto rounded-r4 border"
						src={src}
					/>
				</button>
			)}
		</ImageContextMenu>
	);
}

export interface StepScreenshotsProps
{
	images: readonly ToolResultImage[];
	/** Open 8px above the images, as an expanded step's body does; a lone row's card sits flush. */
	padTop?: boolean;
	/** Each image's step label, captioning it in the viewer. */
	captions: readonly (string | undefined)[];
}

/**
 * A step's full-size screenshots (upstream cb6930dae `md`/`Vw`): one "View
 * screenshot" button per image, drawn at the end of an expanded step's body
 * and, for a lone tool row, as a card after the row.
 */
export function StepScreenshots({images, padTop = true, captions}: StepScreenshotsProps)
{
	const cardsRef = useRef<HTMLDivElement>(null);
	const viewer = useScreenshotViewer(
		images,
		captions,
		(index) => cardsRef.current?.querySelectorAll("img")[index] ?? null,
	);
	return (
		<div
			ref={cardsRef}
			data-step-screenshots=""
			className={`flex flex-col items-start gap-1${padTop ? " pt-p8" : ""}`}
		>
			{images.map((image, index) => (
				<StepScreenshot
					key={index}
					src={imageSrc(image)}
					label={captions[index] ?? "Screenshot"}
					onOpen={(opener) =>
					{
						viewer.open(index, opener);
					}}
				/>
			))}
			{viewer.viewer}
		</div>
	);
}
