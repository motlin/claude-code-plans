/**
 * Upstream's image-viewer open/close motion (shared-25 `ve`, decoded in
 * .llm/upstream-sync/dumps/image-attachment-gallery-viewer-bundle-2026-12-24.js.txt):
 * a clone of the image flies from its thumbnail to the picture as the dialog
 * fades in, and back to the shown image's thumbnail as the dialog's colour
 * fades out. Nothing moves under reduced motion or without Element.animate.
 */

import {isMotionReduced} from "./reduced-motion";

const OPEN_MS = 350;
const CLOSE_MS = 250;
const FLIGHT_EASING = "cubic-bezier(0.32, 0.72, 0, 1)";
/** Keeps an image out of sight while its clone stands in for it. */
const HELD: PropertyIndexedKeyframes =
{
	opacity: [0, 0],
};

/** The two ends of the flight for the image now showing. */
export interface FlightEnds
{
	picture: HTMLImageElement | null;
	thumbnail: HTMLImageElement | null;
}

interface FlightBox extends Keyframe
{
	left: string;
	top: string;
	width: string;
	height: string;
	objectPosition: string;
}

/** Where the image's pixels are drawn (inside any letterbox), or undefined when it is not laid out or is above or below the window. */
function drawnBox(image: HTMLImageElement | null): FlightBox | undefined
{
	if (image === null) return undefined;
	const rect = image.getBoundingClientRect();
	if (rect.width === 0 || rect.bottom < 0 || rect.top > window.innerHeight) return undefined;
	const {objectFit, objectPosition} = getComputedStyle(image);
	let {width, height} = rect;
	if (image.naturalWidth > 0 && (objectFit === "contain" || objectFit === "scale-down"))
	{
		const ratio = image.naturalWidth / image.naturalHeight;
		width = Math.min(width, height * ratio);
		height = width / ratio;
	}
	return {
		left: `${rect.left + (rect.width - width) / 2}px`,
		top: `${rect.top + (rect.height - height) / 2}px`,
		width: `${width}px`,
		height: `${height}px`,
		objectPosition,
	};
}

/** Puts a decorative node over everything, and removes it once its animation ends. */
function animateOverlay(
	node: HTMLElement,
	className: string,
	keyframes: Keyframe[],
	duration: number,
	easing: string,
): void
{
	node.className = `pointer-events-none fixed ${className}`;
	node.setAttribute("aria-hidden", "true");
	node.style.zIndex = "2147483000";
	document.body.append(node);
	node.animate(
		keyframes,
		{
			duration,
			easing,
			fill: "both",
		},
	).onfinish = () =>
	{
		node.remove();
	};
}

function flyClone(image: HTMLImageElement, from: Keyframe, to: Keyframe, duration: number): HTMLImageElement
{
	const clone = document.importNode(image, false);
	clone.alt = "";
	animateOverlay(clone, "max-w-none rounded-md object-cover", [from, to], duration, FLIGHT_EASING);
	return clone;
}

/**
 * Plays the opening, and returns the closing: call it while the dialog is still
 * laid out, as it unmounts. `ends` is read again then, for the image showing by
 * that time.
 */
export function flyImageViewer(dialog: HTMLElement, ends: () => FlightEnds): (() => void) | undefined
{
	if (typeof dialog.animate !== "function" || isMotionReduced()) return undefined;
	const {picture, thumbnail} = ends();
	const from = drawnBox(thumbnail);
	const to = drawnBox(picture);
	dialog.animate(
		{
			opacity: [0, 1],
		},
		{
			duration: OPEN_MS,
			easing: "ease",
			fill: "backwards",
		},
	);
	let clone: HTMLImageElement | undefined;
	let held: Animation | undefined;
	if (picture !== null && thumbnail !== null && from !== undefined && to !== undefined)
	{
		clone = flyClone(picture.complete ? picture : thumbnail, from, to, OPEN_MS);
		picture.animate(HELD, OPEN_MS);
		held = thumbnail.animate(
			HELD,
			{
				fill: "both",
			},
		);
	}
	return () =>
	{
		const {picture, thumbnail} = ends();
		// Closing mid-flight turns the clone around from where it is.
		const from = (clone === undefined ? undefined : drawnBox(clone)) ?? drawnBox(picture);
		const {backgroundColor} = getComputedStyle(dialog);
		clone?.remove();
		held?.cancel();
		queueMicrotask(() =>
		{
			// Still there when StrictMode only replays the effect.
			if (dialog.isConnected) return;
			const backdrop = document.createElement("div");
			backdrop.style.backgroundColor = backgroundColor;
			animateOverlay(
				backdrop,
				"inset-0",
				[
					{
						opacity: 0,
					},
				],
				CLOSE_MS,
				"ease",
			);
			if (picture === null || from === undefined) return;
			flyClone(
				picture,
				from,
				drawnBox(thumbnail) ??
				{
					...from,
					opacity: 0,
				},
				CLOSE_MS,
			);
			thumbnail?.animate(HELD, CLOSE_MS);
		});
	};
}
