import {Dialog} from "@base-ui/react/dialog";
import
{
	useEffect,
	useId,
	useLayoutEffect,
	useRef,
	useState,
	type KeyboardEvent,
	type MouseEvent,
	type PointerEvent,
} from "react";
import {flushSync} from "react-dom";

import
{
	clampPan,
	fitZoom,
	measureZoom,
	PAN_THRESHOLD,
	pinchZoom,
	WHEEL_LINE,
	WHEEL_RATE,
	zoomTransform,
	type ZoomState,
} from "../lib/image-zoom";
import {CdsButton} from "./ui/button";
import {DialogPopup} from "./ui/dialog-popup";
import {Icon} from "./ui/icon";
import {morph, setMorphName} from "../lib/image-viewer-morph";
import {nativeTitle} from "../lib/visible-text";
import {ImageContextMenu} from "./image-context-menu";
import type {AttachedImage} from "./user-attachments";

/** Slides further than this from the active one are not rendered. */
const RENDERED_NEIGHBOURS = 2;

const SLIDE = "image-viewer-slide absolute inset-0 m-auto flex flex-col items-center justify-center";

interface Pan
{
	pointerId: number;
	startX: number;
	startY: number;
	tx: number;
	ty: number;
}

/** Upstream's dark-mode scope around the header and the footer, whatever the page's theme. */
const DARK_SCOPE = "dark contents text-primary";
const FOOTER =
	"absolute inset-x-0 bottom-0 grid min-h-20 items-center gap-x-2 px-6 max-sm:pb-2 sm:grid-cols-[1fr_auto_1fr] from-black/80 from-75% max-sm:bg-black/80 sm:bg-gradient-to-t";
/** A footer with no captions shrinks in a short window. */
const UNCAPTIONED_FOOTER = `${FOOTER} not-touch:vh-max-420:min-h-11 not-touch:max-sm:vh-max-420:pb-1`;

function stopPropagation(event: MouseEvent)
{
	event.stopPropagation();
}

/** Whether the event started inside the element, not in a menu portalled from it. */
function startedInside(event: KeyboardEvent | MouseEvent | PointerEvent): boolean
{
	return event.target instanceof Node && event.currentTarget.contains(event.target);
}

/** A click with no pointer behind it (assistive tech, element.click()). */
function isSyntheticClick(event: MouseEvent): boolean
{
	const native = event.nativeEvent;
	return event.detail === 0 && !("pointerType" in native && native.pointerType !== "");
}

/** A wheel "page" moves by the popup's size, or a line when the popup has none. */
function pageUnit(size: number): number
{
	return size === 0 ? WHEEL_LINE : size;
}

function slideClass(active: boolean, zoomed: boolean): string
{
	if (active) return `${SLIDE} ${zoomed ? "[&_img]:cursor-zoom-out" : "[&_img]:cursor-zoom-in"}`;
	return `${SLIDE} ${zoomed ? "invisible" : "cursor-interactive opacity-40 hover:opacity-70"}`;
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

export function ImageViewer({
	images,
	index,
	origin = null,
	captions,
	fallbackFocus,
	sessionId,
	onIndexChange,
	onClose,
}: {
	images: readonly AttachedImage[];
	index: number;
	/** The thumbnail that opened the viewer: the open/close morph's other end. */
	origin?: HTMLElement | null;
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
	const [openIndex] = useState(index);
	const openedRef = useRef(false);
	const focusedIndexRef = useRef(index);
	const panRef = useRef<Pan | null>(null);
	const draggedRef = useRef(false);
	const [popup, setPopup] = useState<HTMLDivElement | null>(null);
	const [zoom, setZoom] = useState<ZoomState | null>(null);
	const [zoomIndex, setZoomIndex] = useState(index);
	if (zoomIndex !== index)
	{
		setZoomIndex(index);
		setZoom(null);
	}
	const zoomRef = useRef(zoom);
	useEffect(() =>
	{
		zoomRef.current = zoom;
	}, [zoom]);
	const zoomed = zoom !== null;
	useLayoutEffect(() =>
	{
		if (popup === null || openedRef.current) return;
		openedRef.current = true;
		const img = origin === null ? null : activeImgRef.current;
		setMorphName(origin, true);
		// Transparent rather than hidden, so the dialog's initial focus still lands while the snapshot is taken.
		popup.style.opacity = "0";
		morph(
			() =>
			{
				setMorphName(origin, false);
				if (origin !== null) origin.style.visibility = "hidden";
				popup.style.opacity = "";
				setMorphName(img, true);
			},
			() =>
			{
				setMorphName(img, false);
			},
		);
	}, [popup, origin]);
	useEffect(
		() => () =>
		{
			if (origin !== null) origin.style.visibility = "";
		},
		[origin],
	);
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
		const morphBack = origin !== null && index === openIndex;
		setMorphName(activeImgRef.current, morphBack);
		morph(
			() =>
			{
				flushSync(onClose);
				if (origin !== null)
				{
					origin.style.visibility = "";
					setMorphName(origin, morphBack);
				}
				returnFocus?.focus(
					{
						preventScroll: true,
					},
				);
				if (fallbackFocus !== undefined && focusLost())
					fallbackFocus()?.focus(
						{
							preventScroll: true,
						},
					);
			},
			() =>
			{
				setMorphName(origin, false);
			},
		);
	};
	useEffect(() =>
	{
		if (!zoomed) return undefined;
		const unzoom = () =>
		{
			setZoom(null);
		};
		window.addEventListener("resize", unzoom);
		return () =>
		{
			window.removeEventListener("resize", unzoom);
		};
	}, [zoomed]);
	useEffect(() =>
	{
		if (popup === null) return undefined;
		const onWheel = (event: WheelEvent) =>
		{
			const img = activeImgRef.current;
			if (panRef.current !== null || img === null) return;
			const unit = event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? 1 : WHEEL_LINE;
			const page = event.deltaMode === WheelEvent.DOM_DELTA_PAGE;
			const unitX = page ? pageUnit(popup.clientWidth) : unit;
			const unitY = page ? pageUnit(popup.clientHeight) : unit;
			if (event.ctrlKey)
			{
				event.preventDefault();
				const geometry = zoomRef.current === null ? measureZoom(img, popup) : null;
				const point =
				{
					clientX: event.clientX,
					clientY: event.clientY,
				};
				const factor = Math.exp(-event.deltaY * unit * WHEEL_RATE);
				setZoom((current) => pinchZoom(current, geometry, factor, point));
				return;
			}
			if (zoomRef.current === null) return;
			event.preventDefault();
			setZoom((current) =>
			{
				if (current === null) return current;
				const tx = clampPan(current.tx - event.deltaX * unitX, current.maxTx);
				const ty = clampPan(current.ty - event.deltaY * unitY, current.maxTy);
				return tx === current.tx && ty === current.ty
					? current
					:
						{
							...current,
							tx,
							ty,
							idealTx: tx,
							idealTy: ty,
						};
			});
		};
		popup.addEventListener(
			"wheel",
			onWheel,
			{
				passive: false,
			},
		);
		return () =>
		{
			popup.removeEventListener("wheel", onWheel);
		};
	}, [popup]);
	const toggleZoom = (
		point:
		{
			clientX: number;
			clientY: number;
		} | null,
	) =>
	{
		const img = activeImgRef.current;
		if (img === null) return;
		setZoom(zoom === null ? fitZoom(img, popup, point) : null);
	};
	const onPictureClick = (event: MouseEvent<HTMLDivElement>) =>
	{
		event.stopPropagation();
		if (panRef.current !== null || !startedInside(event)) return;
		toggleZoom(isSyntheticClick(event) ? null : event);
	};
	const onPictureKeyDown = (event: KeyboardEvent<HTMLDivElement>) =>
	{
		if ((event.key !== "Enter" && event.key !== " ") || !startedInside(event)) return;
		event.preventDefault();
		toggleZoom(null);
	};
	const onPanStart = (event: PointerEvent<HTMLDivElement>) =>
	{
		if (zoom === null || event.button !== 0 || panRef.current !== null || !startedInside(event)) return;
		draggedRef.current = false;
		panRef.current =
		{
			pointerId: event.pointerId,
			startX: event.clientX,
			startY: event.clientY,
			tx: zoom.tx,
			ty: zoom.ty,
		};
		event.currentTarget.setPointerCapture(event.pointerId);
	};
	const onPanMove = (event: PointerEvent<HTMLDivElement>) =>
	{
		const pan = panRef.current;
		if (pan === null || zoom === null || pan.pointerId !== event.pointerId) return;
		const dx = event.clientX - pan.startX;
		const dy = event.clientY - pan.startY;
		if (!draggedRef.current && Math.hypot(dx, dy) < PAN_THRESHOLD) return;
		draggedRef.current = true;
		pan.tx = clampPan(zoom.tx + dx, zoom.maxTx);
		pan.ty = clampPan(zoom.ty + dy, zoom.maxTy);
		event.currentTarget.style.transform = zoomTransform(
			{
				...zoom,
				tx: pan.tx,
				ty: pan.ty,
			},
		);
	};
	const onPanEnd = (event: PointerEvent<HTMLDivElement>) =>
	{
		const pan = panRef.current;
		if (pan === null || pan.pointerId !== event.pointerId) return;
		panRef.current = null;
		if (!draggedRef.current) return;
		setZoom(
			(current) =>
				current &&
				{
					...current,
					tx: pan.tx,
					ty: pan.ty,
					idealTx: pan.tx,
					idealTy: pan.ty,
				},
		);
		setTimeout(() =>
		{
			draggedRef.current = false;
		}, 0);
	};
	const captionId = useId();
	const caption = captions?.[index];
	const several = images.length > 1;
	const onKeyDown = (event: KeyboardEvent) =>
	{
		if (event.defaultPrevented) return;
		const targets: Partial<Record<string, number>> =
		{
			ArrowLeft: index - 1,
			ArrowRight: index + 1,
			Home: 0,
			End: images.length - 1,
		};
		const target = targets[event.key];
		if (target === undefined) return;
		event.preventDefault();
		onIndexChange(Math.min(Math.max(target, 0), images.length - 1));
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
					onClickCapture={(event) =>
					{
						if (draggedRef.current) event.stopPropagation();
					}}
					onClick={(event) =>
					{
						// The portal still bubbles through React: a viewer opened from inside a row never toggles it.
						event.stopPropagation();
						if (zoomed) setZoom(null);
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
							const slideZoom = active ? zoom : null;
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
										onIndexChange(slideIndex);
									}}
									className={slideClass(active, zoomed)}
									style={
									{
										translate: `calc(${slideIndex - index} * (100% + 2rem))`,
									}}
								>
									<div>
										<div
											ref={active ? activeButtonRef : undefined}
											role="button"
											aria-pressed={zoomed}
											aria-label={`Zoom image: ${image.label}`}
											aria-describedby={active && caption !== undefined ? captionId : undefined}
											tabIndex={active ? 0 : -1}
											onClick={active ? onPictureClick : undefined}
											onKeyDown={active ? onPictureKeyDown : undefined}
											onPointerDown={slideZoom === null ? undefined : onPanStart}
											onPointerMove={slideZoom === null ? undefined : onPanMove}
											onPointerUp={active ? onPanEnd : undefined}
											onPointerCancel={active ? onPanEnd : undefined}
											style={
												slideZoom === null
													? undefined
													:
														{
															transform: zoomTransform(slideZoom),
															touchAction: "none",
														}
											}
											className="rounded-md text-white outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:outline-hidden"
										>
											{/* Upstream's gallery slide (cdc2e8a7b `g`): only the active image opens the image menu. */}
											<ImageContextMenu
												src={image.src}
												path={image.path}
												sessionId={sessionId}
												disabled={!active}
											>
												<img
													ref={active ? activeImgRef : undefined}
													src={image.src}
													alt={image.label}
													decoding={
														Math.abs(slideIndex - openIndex) === 1 && !active
															? "async"
															: "sync"
													}
													draggable={false}
													referrerPolicy="no-referrer"
													className="block max-h-[var(--slide-h)] max-w-[var(--slide-w)] rounded-md"
												/>
											</ImageContextMenu>
										</div>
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
												onIndexChange(index - 1);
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
												onIndexChange(index + 1);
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
