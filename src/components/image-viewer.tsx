import {Dialog} from "@base-ui/react/dialog";
import
{
	useEffect,
	useEffectEvent,
	useId,
	useLayoutEffect,
	useRef,
	useState,
	type ComponentProps,
	type KeyboardEvent,
	type MouseEvent,
	type PointerEvent as ReactPointerEvent,
	type Ref,
} from "react";
import {flushSync} from "react-dom";

import
{
	PAN_THRESHOLD,
	panZoom,
	pinchFactor,
	scaleZoom,
	UNZOOMED,
	WHEEL_LINE,
	watchSmartZoom,
	type Point,
	type Zoom,
} from "../lib/image-zoom";
import {CdsButton} from "./ui/button";
import {DialogPopup} from "./ui/dialog-popup";
import {Icon} from "./ui/icon";
import {flyImageViewer} from "../lib/image-viewer-flight";
import {watchSlideSwipe} from "../lib/slide-swipe";
import {nativeTitle} from "../lib/visible-text";
import {ImageContextMenu} from "./image-context-menu";
import type {AttachedImage} from "./user-attachments";

/** Slides further than this from the active one are not rendered. */
const RENDERED_NEIGHBOURS = 2;

const SLIDE = "image-viewer-slide absolute inset-0 m-auto flex flex-col items-center justify-center";
/** Only a swipe moves the slides with a transition; every other way of changing image is instant. */
const SWIPED_SLIDE = `${SLIDE} motion-safe:transition motion-safe:duration-sheet`;

/** A press on the zoomed picture: where it and the image started, and whether it has moved far enough to be a pan. */
interface Pan
{
	startX: number;
	startY: number;
	zoom: Zoom;
	dragged: boolean;
}

/** The direction each arrow key looks in: the image pans the other way. */
const ARROWS: Partial<
	Record<
		string,
		{
			x: number;
			y: number;
		}
	>
> =
{
	ArrowLeft:
	{
		x: -1,
		y: 0,
	},
	ArrowRight:
	{
		x: 1,
		y: 0,
	},
	ArrowUp:
	{
		x: 0,
		y: -1,
	},
	ArrowDown:
	{
		x: 0,
		y: 1,
	},
};
/** The share of the popup one arrow key pans by. */
const ARROW_PAN_FRACTION = 0.1;

/** Upstream's dark-mode scope around the header and the footer, whatever the page's theme. */
const DARK_SCOPE = "dark contents text-primary";
const FOOTER =
	"absolute inset-x-0 bottom-0 grid min-h-20 items-center gap-x-2 px-6 max-sm:pb-2 sm:grid-cols-[1fr_auto_1fr] from-black/80 from-75% max-sm:bg-black/80 sm:bg-gradient-to-t";
/** A footer with no captions shrinks in a short window. */
const UNCAPTIONED_FOOTER = `${FOOTER} not-touch:vh-max-420:min-h-11 not-touch:max-sm:vh-max-420:pb-1`;

/** Upstream's cds Badge at its default size with `variant="danger"`. */
const FAILED_BADGE =
	"inline-flex h-control-nested shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-tint-red px-[var(--cds-pad-sm)] align-middle font-sans text-caption leading-[round(1.25em,1px)] font-medium text-danger";

function stopPropagation(event: MouseEvent)
{
	event.stopPropagation();
}

/** Whether the event started inside the element, not in a menu portalled from it. */
function startedInside(event: KeyboardEvent | MouseEvent | ReactPointerEvent): boolean
{
	return event.target instanceof Node && event.currentTarget.contains(event.target);
}

/** A click with no pointer behind it (assistive tech, element.click()). */
function isSyntheticClick(event: MouseEvent): boolean
{
	const native = event.nativeEvent;
	return event.detail === 0 && !("pointerType" in native && native.pointerType !== "");
}

/** Pixels per unit of a plain wheel event: a pixel, a line, or the popup's height for a page. */
function wheelUnit(event: WheelEvent, popup: HTMLElement): number
{
	if (event.deltaMode === WheelEvent.DOM_DELTA_PIXEL) return 1;
	return event.deltaMode === WheelEvent.DOM_DELTA_LINE ? WHEEL_LINE : popup.clientHeight;
}

function slideClass(active: boolean, zoomed: boolean, swiped: boolean): string
{
	const slide = swiped ? SWIPED_SLIDE : SLIDE;
	if (active) return `${slide} ${zoomed ? "[&_img]:cursor-zoom-out" : "[&_img]:cursor-zoom-in"}`;
	return `${slide} ${zoomed ? "invisible" : "cursor-interactive opacity-40 hover:opacity-70"}`;
}

/** The size variables' modifiers (`.image-viewer*` in globals.css): several images, a footer, captions beside a pager. */
function popupClass(several: boolean, captioned: boolean): string
{
	return [
		"fixed inset-0 overflow-clip outline-none bg-black/80 image-viewer",
		...(several ? ["image-viewer-carousel"] : []),
		...(several || captioned ? ["image-viewer-with-footer"] : []),
		...(several && captioned ? ["image-viewer-with-attribution"] : []),
	].join(" ");
}

function focusedElement(): HTMLElement | null
{
	return typeof document !== "undefined" && document.activeElement instanceof HTMLElement
		? document.activeElement
		: null;
}

function focusLost(): boolean
{
	return document.activeElement === null || document.activeElement === document.body;
}

/** Upstream's Previous and Next: a 40px ghost button that stays focusable but inert at its end of the strip. */
function PagerButton({
	direction,
	inert,
	onPress,
}: {
	direction: "previous" | "next";
	inert: boolean;
	onPress: () => void;
})
{
	return (
		<CdsButton
			variant="ghost"
			size="lg"
			iconOnly
			icon={<Icon name={direction === "previous" ? "CaretLeft" : "CaretRight"} />}
			aria-label={direction === "previous" ? "Previous image" : "Next image"}
			aria-disabled={inert}
			onClick={() =>
			{
				if (!inert) onPress();
			}}
			className="aria-disabled:pointer-events-none aria-disabled:text-alpha-4"
		/>
	);
}

/**
 * The context-menu key fires on the focused picture button, outside the image's menu trigger: send it on to the image's
 * centre. Only when the button itself is the target, so the event sent on does not come back round.
 */
function openImageMenuFromKey(event: MouseEvent<HTMLDivElement>)
{
	if (event.target !== event.currentTarget) return;
	const picture = event.currentTarget.querySelector("img");
	if (picture === null) return;
	event.stopPropagation();
	const rect = picture.getBoundingClientRect();
	const unhandled = picture.dispatchEvent(
		new PointerEvent(
			"contextmenu",
			{
				bubbles: true,
				cancelable: true,
				button: event.button,
				clientX: rect.left + rect.width / 2,
				clientY: rect.top + rect.height / 2,
			},
		),
	);
	if (!unhandled) event.preventDefault();
}

type PictureHandlers = Pick<ComponentProps<"div">, "onClick" | "onKeyDown" | "onPointerDown" | "onPointerMove">;

/** Upstream's `Tl`: a slide's image as the zoom button, or an alert in a named group once the image has failed. */
function Picture({
	image,
	sessionId,
	active,
	zoom,
	pressed,
	decoding,
	captionId,
	buttonRef,
	imgRef,
	handlers,
}: {
	image: AttachedImage;
	sessionId: string | undefined;
	active: boolean;
	/** The zoom this picture is drawn at, or null at fit. */
	zoom: Zoom | null;
	pressed: boolean;
	decoding: "async" | "sync";
	captionId: string | undefined;
	buttonRef: Ref<HTMLDivElement> | undefined;
	imgRef: Ref<HTMLImageElement> | undefined;
	handlers: PictureHandlers | undefined;
})
{
	const [failedSrc, setFailedSrc] = useState<string | null>(null);
	const failed = failedSrc === image.src;
	return (
		<div
			{...handlers}
			ref={buttonRef}
			role={failed ? "group" : "button"}
			aria-pressed={failed ? undefined : pressed}
			aria-label={failed ? image.label : `Zoom image: ${image.label}`}
			aria-describedby={captionId}
			tabIndex={active && !failed ? 0 : -1}
			onContextMenu={openImageMenuFromKey}
			style={
				zoom === null
					? undefined
					:
						{
							transform: `scale(${zoom.scale})`,
							touchAction: "none",
						}
			}
			className="rounded-md text-white outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:outline-hidden"
		>
			{!failed && (
				// Upstream's gallery slide (cdc2e8a7b `g`): only the active image opens the image menu.
				<ImageContextMenu src={image.src} path={image.path} sessionId={sessionId} disabled={!active}>
					<img
						ref={imgRef}
						src={image.src}
						alt={image.label}
						decoding={decoding}
						draggable={false}
						referrerPolicy="no-referrer"
						onError={(event) =>
						{
							const {complete, naturalWidth} = event.currentTarget;
							if (complete && naturalWidth === 0) setFailedSrc(image.src);
						}}
						className="block max-h-[var(--slide-h)] max-w-[var(--slide-w)] rounded-md"
					/>
				</ImageContextMenu>
			)}
			{failed && active && (
				<span data-cds="Badge" role="alert" className={FAILED_BADGE}>
					Image unavailable
				</span>
			)}
		</div>
	);
}

export function ImageViewer({
	images,
	index,
	originEl,
	captions,
	fallbackFocus,
	sessionId,
	onIndexChange,
	onClose,
}: {
	images: readonly AttachedImage[];
	index: number;
	/** The thumbnail showing an image, if there is one: the other end of the open and close flights. */
	originEl?: (index: number) => HTMLImageElement | null;
	/**
	 * Per-slide captions (upstream's `renderAttribution`): the footer then
	 * always renders, the active slide's caption at its start, even for one image.
	 */
	captions?: readonly (string | undefined)[];
	/** Where focus goes on close when what had focus is gone and it fell to the body. */
	fallbackFocus?: () => HTMLElement | null;
	/** The session a referenced image's Attach as context goes to. */
	sessionId?: string | undefined;
	onIndexChange: (index: number) => void;
	onClose: () => void;
})
{
	const stripRef = useRef<HTMLDivElement>(null);
	const activeImgRef = useRef<HTMLImageElement>(null);
	const activeButtonRef = useRef<HTMLDivElement>(null);
	const [returnFocus] = useState(focusedElement);
	// Opened by mouse: Escape would otherwise leave a focus ring on the tile that never had one.
	const [returnQuietly] = useState(() => returnFocus?.matches(":focus-visible") === false);
	const [openIndex] = useState(index);
	const focusedIndexRef = useRef(index);
	const panRef = useRef<Pan | null>(null);
	const [popup, setPopup] = useState<HTMLDivElement | null>(null);
	const [zoom, setZoom] = useState(UNZOOMED);
	const [zoomIndex, setZoomIndex] = useState(index);
	if (zoomIndex !== index)
	{
		setZoomIndex(index);
		setZoom(UNZOOMED);
	}
	const zoomed = zoom.scale > 1;
	/** Whether a swipe made the last change of image. */
	const [swiped, setSwiped] = useState(false);
	const flightEnds = useEffectEvent(() => (
	{
		picture: activeImgRef.current,
		thumbnail: originEl?.(index) ?? null,
	}));
	useLayoutEffect(() => (popup === null ? undefined : flyImageViewer(popup, () => flightEnds())), [popup]);
	useEffect(() =>
	{
		if (focusedIndexRef.current === index) return;
		focusedIndexRef.current = index;
		const focused = document.activeElement;
		const strip = stripRef.current;
		// Focus in the strip or on something around it (the popup, the body); a pager button keeps it.
		if (focused === null || strip?.contains(focused) === true || focused.contains(strip))
			activeButtonRef.current?.focus(
				{
					preventScroll: true,
				},
			);
	}, [index]);
	const requestClose = () =>
	{
		flushSync(onClose);
		returnFocus?.focus(
			{
				preventScroll: true,
				...(returnQuietly
					?
						{
							focusVisible: false,
						}
					: {}),
			},
		);
		if (fallbackFocus !== undefined && focusLost())
			fallbackFocus()?.focus(
				{
					preventScroll: true,
				},
			);
	};
	const panBy = (dx: number, dy: number, from?: Zoom) =>
	{
		const picture = activeImgRef.current;
		if (picture === null || popup === null) return;
		setZoom((current) => panZoom(picture, popup, from ?? current, dx, dy));
	};
	const zoomBy = (factor: number, point: Point | null) =>
	{
		const picture = activeImgRef.current;
		if (picture === null || popup === null) return;
		setZoom((current) => scaleZoom(picture, popup, current, factor, point));
	};
	const toggleZoom = (point: Point | null) =>
	{
		zoomBy(zoomed ? 0 : Infinity, point);
	};
	const onWheel = useEffectEvent((event: WheelEvent) =>
	{
		if (popup === null) return;
		if (event.ctrlKey)
		{
			event.preventDefault();
			zoomBy(pinchFactor(event), event);
			return;
		}
		if (!zoomed) return;
		event.preventDefault();
		const unit = wheelUnit(event, popup);
		panBy(-event.deltaX * unit, -event.deltaY * unit);
	});
	const onSmartZoom = useEffectEvent(toggleZoom);
	useEffect(() =>
	{
		if (popup === null) return undefined;
		const handleWheel = (event: WheelEvent) =>
		{
			onWheel(event);
		};
		popup.addEventListener(
			"wheel",
			handleWheel,
			{
				passive: false,
			},
		);
		const unwatchSmartZoom = watchSmartZoom(
			popup,
			() => activeImgRef.current,
			(point) =>
			{
				onSmartZoom(point);
			},
		);
		return () =>
		{
			popup.removeEventListener("wheel", handleWheel);
			unwatchSmartZoom();
		};
	}, [popup]);
	const onPictureClick = (event: MouseEvent<HTMLDivElement>) =>
	{
		event.stopPropagation();
		if (!startedInside(event)) return;
		if (isSyntheticClick(event)) toggleZoom(null);
		else if (panRef.current?.dragged !== true) toggleZoom(event);
	};
	const onPictureKeyDown = (event: KeyboardEvent<HTMLDivElement>) =>
	{
		if ((event.key !== "Enter" && event.key !== " ") || !startedInside(event)) return;
		event.preventDefault();
		toggleZoom(null);
	};
	const onPanStart = (event: ReactPointerEvent<HTMLDivElement>) =>
	{
		panRef.current = null;
		if (!zoomed || !event.isPrimary || event.button !== 0 || !startedInside(event)) return;
		panRef.current =
		{
			startX: event.clientX,
			startY: event.clientY,
			zoom,
			dragged: false,
		};
		// On the image, so the click that ends a drag off its edge still lands on the picture, not the backdrop.
		activeImgRef.current?.setPointerCapture(event.pointerId);
	};
	const onPanMove = (event: ReactPointerEvent<HTMLDivElement>) =>
	{
		const pan = panRef.current;
		if (pan === null || !zoomed || event.buttons !== 1) return;
		const dx = event.clientX - pan.startX;
		const dy = event.clientY - pan.startY;
		pan.dragged ||= Math.hypot(dx, dy) > PAN_THRESHOLD;
		panBy(dx, dy, pan.zoom);
	};
	const pictureHandlers: PictureHandlers =
	{
		onClick: onPictureClick,
		onKeyDown: onPictureKeyDown,
		onPointerDown: onPanStart,
		onPointerMove: onPanMove,
	};
	const captionId = useId();
	const caption = captions?.[index];
	const several = images.length > 1;
	/** Unzooms even when already on that image: Home on the first, End on the last. */
	const goTo = (target: number, bySwipe = false) =>
	{
		setSwiped(bySwipe);
		setZoom(UNZOOMED);
		onIndexChange(Math.min(Math.max(target, 0), images.length - 1));
	};
	const onSwipe = useEffectEvent((direction: "left" | "right") =>
	{
		goTo(index + (direction === "left" ? 1 : -1), true);
	});
	useEffect(() =>
	{
		const strip = stripRef.current;
		// The image menu portals beside the popup, into the dialog's portal.
		const portal = popup?.parentElement;
		if (strip === null || portal === null || portal === undefined || !several || zoomed) return undefined;
		return watchSlideSwipe(strip, portal, (direction) =>
		{
			onSwipe(direction);
		});
	}, [popup, several, zoomed]);
	const onKeyDown = (event: KeyboardEvent) =>
	{
		if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
		const arrow = ARROWS[event.key];
		if (arrow !== undefined && zoomed && popup !== null)
			panBy(
				-arrow.x * popup.offsetWidth * ARROW_PAN_FRACTION,
				-arrow.y * popup.offsetHeight * ARROW_PAN_FRACTION,
			);
		else if (arrow !== undefined && arrow.x !== 0) goTo(index + arrow.x);
		else if (event.key === "Home") goTo(0);
		else if (event.key === "End") goTo(images.length - 1);
		else return;
		event.preventDefault();
	};
	return (
		<Dialog.Root
			open
			onOpenChange={(open) =>
			{
				if (!open) requestClose();
			}}
		>
			{/* On the portal, not the popup: the image menu portals into it and must stack above the popup. */}
			<Dialog.Portal className="relative z-[140]">
				<DialogPopup
					unstyled
					data-cds="Dialog"
					ref={setPopup}
					finalFocus={false}
					onKeyDown={onKeyDown}
					onClick={(event) =>
					{
						// The portal still bubbles through React: a viewer opened from inside a row never toggles it.
						event.stopPropagation();
						if (zoomed) setZoom(UNZOOMED);
						else requestClose();
					}}
					className={popupClass(several, captions !== undefined)}
				>
					<Dialog.Title className="sr-only">Image preview</Dialog.Title>
					<div data-mode="dark" className={DARK_SCOPE}>
						<div className="pointer-events-none absolute inset-x-0 top-0 z-[1] flex items-center justify-end gap-xs p-3 bg-gradient-to-b from-black/80 from-75%">
							<CdsButton
								variant="ghost"
								iconOnly
								icon={<Icon name="X" />}
								aria-label="Close"
								onClick={(event) =>
								{
									event.stopPropagation();
									requestClose();
								}}
								className="[--cds-h-control:1.75rem] touch:[--cds-h-control:2rem] [--upstream-radius:0.5rem] pointer-events-auto"
							/>
						</div>
					</div>
					<div
						ref={stripRef}
						data-viewer-strip=""
						className="absolute inset-0 select-none motion-safe:transition-transform motion-safe:duration-sheet"
					>
						{images.map((image, slideIndex) =>
						{
							if (Math.abs(slideIndex - index) > RENDERED_NEIGHBOURS) return null;
							const active = slideIndex === index;
							const slideZoomed = active && zoomed;
							return (
								// oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- a neighbour is a pointer shortcut (the arrow, Home and End keys and the pager are its keyboard controls)
								<div
									key={image.key}
									data-viewer-slide=""
									aria-hidden={!active}
									onClick={(event) =>
									{
										if (active) return;
										event.stopPropagation();
										goTo(slideIndex);
									}}
									className={slideClass(active, zoomed, swiped)}
									style={
									{
										translate: `calc(${slideIndex - index} * (100% + 2rem))`,
									}}
								>
									<div
										style={
											slideZoomed
												?
													{
														transform: `translate3d(${zoom.x}px, ${zoom.y}px, 1px)`,
													}
												: undefined
										}
									>
										<Picture
											image={image}
											sessionId={sessionId}
											active={active}
											zoom={slideZoomed ? zoom : null}
											pressed={zoomed}
											decoding={
												Math.abs(slideIndex - openIndex) === 1 && !active ? "async" : "sync"
											}
											captionId={active && caption !== undefined ? captionId : undefined}
											buttonRef={active ? activeButtonRef : undefined}
											imgRef={active ? activeImgRef : undefined}
											handlers={active ? pictureHandlers : undefined}
										/>
									</div>
								</div>
							);
						})}
					</div>
					{(captions !== undefined || several) && (
						<div data-mode="dark" className={DARK_SCOPE}>
							{/* oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- only keeps footer clicks from reaching the backdrop's close */}
							<div
								onClick={stopPropagation}
								className={captions === undefined ? UNCAPTIONED_FOOTER : FOOTER}
							>
								<div className="flex min-w-0 items-center">
									{caption !== undefined && (
										<bdi
											id={captionId}
											title={nativeTitle(caption)}
											className="block truncate text-body text-white/80 max-sm:mx-auto sm:max-w-[calc(50vw-7rem)]"
										>
											{caption}
										</bdi>
									)}
								</div>
								{several && (
									<div className="flex items-center gap-1 justify-self-center">
										<PagerButton
											direction="previous"
											inert={index === 0}
											onPress={() =>
											{
												goTo(index - 1);
											}}
										/>
										<span
											aria-live="polite"
											aria-atomic="true"
											className="px-2 text-body text-white/80 tabular-nums select-none"
										>
											{index + 1} of {images.length}
										</span>
										<PagerButton
											direction="next"
											inert={index === images.length - 1}
											onPress={() =>
											{
												goTo(index + 1);
											}}
										/>
									</div>
								)}
							</div>
						</div>
					)}
				</DialogPopup>
			</Dialog.Portal>
		</Dialog.Root>
	);
}
