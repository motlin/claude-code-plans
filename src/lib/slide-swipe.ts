/** Touch swiping between the image viewer's slides, decoded from claude.ai/code (c6d8d8062 `watchSlideSwipe`). */

/** A touch starting this close to either side of the window is left to the system's back gesture. */
const EDGE_GUARD_PX = 24;
/** How far a touch travels before it is either a swipe or given up as a vertical pan. */
const LOCK_PX = 16;
/** How far a released swipe must have travelled to change slide. */
const COMMIT_PX = 40;

interface Touch
{
	pointerId: number;
	startX: number;
	startY: number;
	locked: boolean;
}

/**
 * Makes the strip follow a horizontal touch and reports the finger's direction once it is released far enough along.
 * Listens on the strip's parent, whose `touch-action` leaves horizontal pans to the page only while the page itself is
 * pinch-zoomed. A menu open inside `menuRoot` drops the swipe. Returns the cleanup.
 */
export function watchSlideSwipe(
	strip: HTMLElement,
	menuRoot: ParentNode,
	onSwipe: (direction: "left" | "right") => void,
): () => void
{
	const surface = strip.parentElement;
	if (surface === null) throw new Error("The slide strip has no parent to swipe on");
	const viewport = window.visualViewport;
	let touch: Touch | null = null;
	let swiped = false;
	let pageZoomed = false;

	const syncPageZoom = () =>
	{
		// Undefined in jsdom.
		pageZoomed = (viewport?.scale ?? 1) > 1;
		surface.style.touchAction = pageZoomed ? "" : "pan-y pinch-zoom";
	};
	const reset = () =>
	{
		touch = null;
		strip.style.removeProperty("translate");
		strip.style.removeProperty("transition");
	};
	const onPointerDown = (event: PointerEvent) =>
	{
		reset();
		swiped = false;
		const onSlides = event.target === surface || (event.target instanceof Node && strip.contains(event.target));
		if (!onSlides || pageZoomed || event.pointerType !== "touch" || !event.isPrimary) return;
		if (event.clientX < EDGE_GUARD_PX || event.clientX > window.innerWidth - EDGE_GUARD_PX) return;
		touch =
		{
			pointerId: event.pointerId,
			startX: event.clientX,
			startY: event.clientY,
			locked: false,
		};
	};
	const onPointerMove = (event: PointerEvent) =>
	{
		if (touch === null || touch.pointerId !== event.pointerId) return;
		if (menuRoot.querySelector('[role="menu"]') !== null)
		{
			reset();
			return;
		}
		const dx = event.clientX - touch.startX;
		if (!touch.locked)
		{
			const horizontal = Math.abs(dx);
			const vertical = Math.abs(event.clientY - touch.startY);
			if (Math.max(horizontal, vertical) < LOCK_PX) return;
			if (vertical > horizontal)
			{
				touch = null;
				return;
			}
			touch.locked = true;
			surface.setPointerCapture(event.pointerId);
			strip.style.setProperty("transition", "none");
		}
		strip.style.setProperty("translate", `${dx}px`);
	};
	const onPointerUp = (event: PointerEvent) =>
	{
		if (touch === null || touch.pointerId !== event.pointerId) return;
		const dx = event.clientX - touch.startX;
		swiped = touch.locked;
		reset();
		if (swiped && Math.abs(dx) >= COMMIT_PX) onSwipe(dx < 0 ? "left" : "right");
	};
	/** Keeps a swipe from also clicking what it ended on. */
	const onTouchEnd = (event: Event) =>
	{
		if (swiped && event.cancelable) event.preventDefault();
	};

	syncPageZoom();
	viewport?.addEventListener("resize", syncPageZoom);
	surface.addEventListener("pointerdown", onPointerDown);
	surface.addEventListener("pointermove", onPointerMove);
	surface.addEventListener("pointerup", onPointerUp);
	surface.addEventListener("pointercancel", reset);
	surface.addEventListener("touchend", onTouchEnd);
	return () =>
	{
		reset();
		surface.style.touchAction = "";
		viewport?.removeEventListener("resize", syncPageZoom);
		surface.removeEventListener("pointerdown", onPointerDown);
		surface.removeEventListener("pointermove", onPointerMove);
		surface.removeEventListener("pointerup", onPointerUp);
		surface.removeEventListener("pointercancel", reset);
		surface.removeEventListener("touchend", onTouchEnd);
	};
}
