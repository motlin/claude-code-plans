import {Dialog} from "@base-ui/react/dialog";
import {useQuery} from "@tanstack/react-query";
import {useState} from "react";

import {type SessionDiffFile, sessionDiffFileImagesQueryOptions} from "../../lib/api/session-diff";
import {formatFileSize} from "../../lib/file-preview";
import {useDialogBandBodyClass} from "../ui/dialog-band";
import {DIALOG_2XL_POPUP_CLASS, DIALOG_BODY_CLASS} from "../ui/dialog-classes";
import {DialogHeader} from "../ui/dialog-header";
import {useDialogPad} from "../ui/dialog-pad";
import {DialogPopup} from "../ui/dialog-popup";
import {useLayerClass} from "../ui/layer-depth";
import {Skeleton} from "../ui/skeleton";

export interface ViewedImage
{
	file: SessionDiffFile;
	sessionId: string;
	scopeKey: string;
	/** The root of the repository the pane shows, when it isn't the cwd's. */
	repo: string | undefined;
	/** False while the dialog animates out, which still draws the file. */
	open: boolean;
}

/** Upstream `ul` in its popup: a changed image's sides under its file name. */
export function ChangesImageDialog({
	viewed,
	onClose,
	onClosed,
}: {
	viewed: ViewedImage;
	onClose: () => void;
	onClosed: () => void;
})
{
	const layer = useLayerClass("modal");
	const pad = useDialogPad();
	const bandBody = useDialogBandBodyClass();
	const {path} = viewed.file;
	const nameStart = path.lastIndexOf("/") + 1;
	const directory = nameStart > 0 ? path.slice(0, nameStart - 1) : undefined;
	return (
		<Dialog.Root
			open={viewed.open}
			onOpenChange={(open) =>
			{
				if (!open) onClose();
			}}
			onOpenChangeComplete={(open) =>
			{
				if (!open) onClosed();
			}}
		>
			<Dialog.Portal>
				<Dialog.Backdrop
					className={`fixed inset-0 ${layer} bg-backdrop transition-opacity duration-200 ease-out data-[ending-style]:opacity-0 data-[starting-style]:opacity-0 motion-reduce:transition-none`}
				/>
				<DialogPopup className={`${DIALOG_2XL_POPUP_CLASS} ${layer}`}>
					<div className={`${DIALOG_BODY_CLASS} ${pad.p} ${pad.ring} ${bandBody}`}>
						<DialogHeader title={path.slice(nameStart)} description={directory} />
						<ImageSides {...viewed} />
					</div>
				</DialogPopup>
			</Dialog.Portal>
		</Dialog.Root>
	);
}

/** Upstream `ul`'s body: both sides of a changed image, or the one side an added or deleted image has. */
function ImageSides({file, sessionId, scopeKey, repo}: ViewedImage)
{
	const {path, oldPath, status} = file;
	const {data, isError} = useQuery(sessionDiffFileImagesQueryOptions(sessionId, scopeKey, path, repo));
	const images =
		data ??
		(isError
			?
				{
					before: null,
					after: null,
				}
			: undefined);
	const added = status === "added";
	const deleted = status === "deleted";
	return (
		<div
			aria-busy={images === undefined}
			className={`grid grid-cols-1 gap-md${added || deleted ? "" : " sm:grid-cols-2"}`}
		>
			{!added && (
				<ImageFigure
					label={deleted ? "Deleted" : "Before"}
					alt={deleted ? path : `${oldPath ?? path} before the change`}
					source={images?.before}
				/>
			)}
			{!deleted && (
				<ImageFigure
					label={added ? "Added" : "After"}
					alt={added ? path : `${path} after the change`}
					source={images?.after}
				/>
			)}
		</div>
	);
}

/** Upstream `dl`: one side's image; `source` is undefined while loading and null when there is nothing to show. */
function ImageFigure({label, alt, source}: {label: string; alt: string; source: string | null | undefined})
{
	// Kept with the source it was read from, so a new image never shows the last one's size. A null size didn't decode.
	const [decoded, setDecoded] = useState<
	{
		source: string;
		size:
		{
			width: number;
			height: number;
		} | null;
	} | null>(null);
	const size = decoded !== null && decoded.source === source ? decoded.size : undefined;
	const unavailable = source === null || size === null;
	return (
		<figure className="flex min-w-0 flex-col gap-sm">
			<figcaption className="flex items-baseline justify-between gap-md text-body">
				<span className="text-secondary">{label}</span>
				{source && size && (
					<span className="flex min-w-0 gap-sm text-footnote tabular-nums text-muted-as-secondary">
						<span>{`${size.width} × ${size.height}`}</span>
						<span>{formatFileSize(dataUrlBytes(source))}</span>
					</span>
				)}
			</figcaption>
			<div className="flex h-80 items-center justify-center overflow-hidden rounded bg-surface-1 p-sm shadow-card-ring">
				{source === undefined && <Skeleton className="size-full animate-placeholder-reveal" />}
				{unavailable && <span className="text-body text-muted-as-secondary">Image not available</span>}
				{source && !unavailable && (
					<img
						src={source}
						alt={alt}
						draggable={false}
						className="max-h-full max-w-full object-contain"
						onLoad={({currentTarget}) =>
						{
							setDecoded(
								{
									source,
									size:
									{
										width: currentTarget.naturalWidth,
										height: currentTarget.naturalHeight,
									},
								},
							);
						}}
						onError={() =>
						{
							setDecoded(
								{
									source,
									size: null,
								},
							);
						}}
					/>
				)}
			</div>
		</figure>
	);
}

/** Upstream `rl`: the byte size of a base64 data URL's content. */
function dataUrlBytes(url: string): number
{
	const base64 = url.slice(url.indexOf(",") + 1);
	const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
	return Math.floor((base64.length * 3) / 4) - padding;
}
