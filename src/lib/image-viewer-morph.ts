/**
 * The composer ImagePreviewModal's open/close morph (cb1b78cfa, shared-10 `Uy`):
 * a View Transition that morphs the clicked thumbnail into the image and back, a
 * crossfade when there is no thumbnail, and nothing under reduced motion (the OS
 * query or html[data-reduce-motion=true]). The sent-image viewer flies a clone
 * instead (image-viewer-flight.ts).
 */

import {isMotionReduced} from "./reduced-motion";

interface TransitionDocument
{
	startViewTransition?: (update: () => void) =>
	{
		finished: Promise<unknown>;
	};
}

/** Starts a view transition running `update`, or runs it at once when motion is unwanted or unsupported. */
export function morph(update: () => void, onFinished?: () => void): boolean
{
	const start = (document as TransitionDocument).startViewTransition;
	if (start === undefined || isMotionReduced())
	{
		update();
		return false;
	}
	const transition = start.call(document, update);
	if (onFinished !== undefined) void transition.finished.finally(onFinished);
	return true;
}

/** Names (or unnames) one end of the morph. */
export function setMorphName(element: HTMLElement | null, named: boolean, name: string): void
{
	if (element !== null) element.style.viewTransitionName = named ? name : "";
}
