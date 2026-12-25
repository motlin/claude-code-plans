/**
 * Upstream's image-viewer zoom math (shared-25 `i8`, `aN`, `lT`, `Ae`), decoded in
 * .llm/upstream-sync/dumps/image-attachment-gallery-viewer-bundle-2026-12-24.js.txt.
 */

/** The smallest scale a full zoom reaches, even for an image already at natural size. */
const MIN_MAX_SCALE = 2;
/** Pixels a pointer must travel for a press on a zoomed image to count as a pan. */
export const PAN_THRESHOLD = 4;
/** Pixels per wheel line. */
export const WHEEL_LINE = 16;
/** Wheel zoom rate: scale multiplies by exp(-deltaY * WHEEL_RATE). */
const WHEEL_RATE = 0.01;
/** How far one ctrl+wheel event can zoom out or in. */
const MIN_PINCH_FACTOR = 0.8;
const MAX_PINCH_FACTOR = 1.25;
/** How much of the popup a zoomed image must keep covering while panned. */
const PAN_LIMIT_FRACTION = 0.7;
/** A smart zoom waits this long, in case the ctrl+wheel turns out to be the start of a pinch. */
const SMART_ZOOM_DELAY = 120;
/** A smart zoom this soon after a pinch moved is the pinch's own tail. */
const PINCH_QUIET = 500;

/** The image's scale over its fitted size, and its offset in pixels from the popup's centre. */
export interface Zoom
{
	scale: number;
	x: number;
	y: number;
}

export interface Point
{
	clientX: number;
	clientY: number;
}

export const UNZOOMED: Zoom =
{
	scale: 1,
	x: 0,
	y: 0,
};

function clamp(value: number, minimum: number, maximum: number): number
{
	return Math.min(maximum, Math.max(minimum, value));
}

function clampPan(offset: number, size: number, viewport: number, scale: number): number
{
	const limit = ((size + viewport) / 2 - Math.min(size, viewport * PAN_LIMIT_FRACTION)) * Math.min(1, scale - 1);
	return clamp(offset, -limit, limit);
}

/** `zoom` moved by (dx, dy), within the pan limits. */
export function panZoom(picture: HTMLElement, popup: HTMLElement, zoom: Zoom, dx: number, dy: number): Zoom
{
	const {scale, x, y} = zoom;
	return {
		scale,
		x: clampPan(x + dx, picture.offsetWidth * scale, popup.offsetWidth, scale),
		y: clampPan(y + dy, picture.offsetHeight * scale, popup.offsetHeight, scale),
	};
}

/** `zoom` scaled by `factor` (0 fits the image, Infinity zooms all the way), keeping `point` fixed under the cursor. */
export function scaleZoom(
	picture: HTMLImageElement,
	popup: HTMLElement,
	zoom: Zoom,
	factor: number,
	point: Point | null,
): Zoom
{
	// Before layout this is 0/0, which falls back to the minimum.
	const naturalScale = picture.naturalWidth / picture.offsetWidth || 0;
	const scale = clamp(zoom.scale * factor, 1, Math.max(MIN_MAX_SCALE, naturalScale));
	const growth = scale / zoom.scale - 1;
	return panZoom(
		picture,
		popup,
		{
			...zoom,
			scale,
		},
		point === null ? 0 : growth * (zoom.x + popup.offsetWidth / 2 - point.clientX),
		point === null ? 0 : growth * (zoom.y + popup.offsetHeight / 2 - point.clientY),
	);
}

/** The scale factor of one ctrl+wheel (trackpad pinch) event. */
export function pinchFactor(event: WheelEvent): number
{
	const unit = event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? 1 : WHEEL_LINE;
	return clamp(Math.exp(-event.deltaY * unit * WHEEL_RATE), MIN_PINCH_FACTOR, MAX_PINCH_FACTOR);
}

/**
 * Calls `onSmartZoom` for macOS's two-finger double tap, which arrives as a
 * ctrl+wheel with no movement, unless the picture changes first. Returns the cleanup.
 */
export function watchSmartZoom(
	popup: HTMLElement,
	currentPicture: () => HTMLImageElement | null,
	onSmartZoom: (point: Point) => void,
): () => void
{
	let pinchedAt = -Infinity;
	let timer: number | undefined;
	const onWheel = (event: WheelEvent) =>
	{
		if (!event.ctrlKey) return;
		window.clearTimeout(timer);
		if (event.deltaX !== 0 || event.deltaY !== 0)
		{
			pinchedAt = event.timeStamp;
			return;
		}
		if (event.timeStamp - pinchedAt <= PINCH_QUIET) return;
		const picture = currentPicture();
		const src = picture?.src;
		timer = window.setTimeout(() =>
		{
			if (picture !== null && picture === currentPicture() && picture.src === src) onSmartZoom(event);
		}, SMART_ZOOM_DELAY);
	};
	popup.addEventListener(
		"wheel",
		onWheel,
		{
			passive: true,
		},
	);
	return () =>
	{
		window.clearTimeout(timer);
		popup.removeEventListener("wheel", onWheel);
	};
}
