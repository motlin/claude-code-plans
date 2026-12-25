import {lazy, Suspense, useRef, useState, type KeyboardEvent} from "react";

import {useImageFailed} from "../hooks/use-image-failed";
import {ImageContextMenu} from "./image-context-menu";
import {Icon} from "./ui/icon";

// The viewer loads only when a tile opens, keeping its dialog out of the session chunk.
const ImageViewer = lazy(async () =>
	import("./image-viewer").then((module) => (
	{
		default: module.ImageViewer,
	})),
);

/** One image attached to a user message: pasted (a data URL) or referenced by path. */
export interface AttachedImage
{
	key: string;
	src: string;
	/** What the image is, for the viewer and the tile's control. */
	label: string;
	/** The file a referenced image was read from: its menus add the file actions. */
	path?: string;
}

/**
 * One sent image. A failed one is upstream's failed cds tile: 120px square, out of the tab order and not opening the
 * viewer, with an Image glyph over its danger line. The image stays in the tile, unseen, to name it.
 */
function AttachmentTile({
	image,
	sessionId,
	onOpen,
}: {
	image: AttachedImage;
	sessionId: string | undefined;
	onOpen: () => void;
})
{
	const {failed, ref, onError} = useImageFailed(image.src);
	return (
		<div data-attachment-tile="" className="attachment-tile">
			<ImageContextMenu src={image.src} path={image.path} sessionId={sessionId}>
				<span
					{...(failed
						? {}
						:
							{
								role: "button",
								tabIndex: 0,
								"aria-label": `Open ${image.label}`,
								onClick: onOpen,
								onKeyDown: (event: KeyboardEvent) =>
								{
									if (event.key === "Enter" || event.key === " ")
									{
										event.preventDefault();
										onOpen();
									}
								},
							})}
					className={
						failed
							? "attachment-media relative size-[120px] bg-surface-3 shadow-field-drop"
							: "attachment-media cursor-zoom-in"
					}
				>
					<img
						ref={ref}
						src={image.src}
						alt={failed ? image.label : ""}
						loading="lazy"
						decoding="async"
						onError={onError}
						className={failed ? "absolute inset-0 opacity-0" : undefined}
					/>
					{failed && (
						<>
							<span
								aria-hidden
								className="pointer-events-none absolute inset-0 flex items-center justify-center text-ink-muted opacity-50"
							>
								<Icon name="Image" size="lg" />
							</span>
							<span className="absolute inset-x-0 bottom-0 rounded-b-card-xs bg-surface-1 px-sm py-xs text-caption font-normal text-danger select-none">
								<span className="line-clamp-2 break-words [overflow-wrap:anywhere]">
									This image can’t be shown.
								</span>
							</span>
						</>
					)}
				</span>
			</ImageContextMenu>
		</div>
	);
}

/**
 * Upstream's attachments strip above a user bubble: natural-size image tiles,
 * right-aligned and wrapping, two or more halving to 240px wide. A tile opens
 * the image viewer, its image flying out of that tile and, on close, back to the
 * tile of the image then showing.
 */
export function UserAttachments({
	images,
	sessionId,
}: {
	images: readonly AttachedImage[];
	/** The session a referenced image's Attach as context goes to. */
	sessionId?: string | undefined;
})
{
	const [viewing, setViewing] = useState<number | null>(null);
	const stripRef = useRef<HTMLDivElement>(null);
	if (images.length === 0) return null;
	return (
		<div ref={stripRef} data-attachments="" className="attachment-strip">
			{images.map((image, index) => (
				<AttachmentTile
					key={image.key}
					image={image}
					sessionId={sessionId}
					onOpen={() =>
					{
						setViewing(index);
					}}
				/>
			))}
			{viewing !== null && (
				<Suspense fallback={null}>
					<ImageViewer
						images={images}
						index={viewing}
						sessionId={sessionId}
						originEl={(index) =>
							stripRef.current?.querySelectorAll<HTMLImageElement>("[data-attachment-tile] img")[index] ??
							null
						}
						onIndexChange={setViewing}
						onClose={() =>
						{
							setViewing(null);
						}}
					/>
				</Suspense>
			)}
		</div>
	);
}
