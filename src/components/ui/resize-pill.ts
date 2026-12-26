/**
 * Upstream's line pill (shared-38 `IJ`): a full-length 2px `bg-fill-accent` line centred in
 * the handle that fades in 100ms after hover, stays lit while dragging, and goes 3px and rounded when
 * focus-visible. `duration-snap` is 120ms and `duration-base` 200ms.
 */
export const RESIZE_LINE_PILL =
{
	base: "absolute bg-fill-accent transition-opacity [--resize-line:2px]",
	vertical: "inset-y-0 start-[calc(50%_-_var(--resize-line)_/_2)] my-auto w-[var(--resize-line)]",
	horizontal: "inset-x-0 top-[calc(50%_-_var(--resize-line)_/_2)] mx-auto h-[var(--resize-line)]",
	dragging: "opacity-100 duration-[120ms]",
	resting: "opacity-[var(--cds-resize-pill-force,0)] delay-100 duration-200 group-hover/resize:opacity-100",
	focus: "group-focus-visible/resize:rounded-full group-focus-visible/resize:opacity-100 group-focus-visible/resize:delay-0 group-focus-visible/resize:[--resize-line:3px]",
};

/** The pill's class string for one orientation and drag state, in upstream's base/axis/state/focus order. */
export function resizePillClass(orientation: "vertical" | "horizontal", dragging: boolean): string
{
	return [
		RESIZE_LINE_PILL.base,
		RESIZE_LINE_PILL[orientation],
		dragging ? RESIZE_LINE_PILL.dragging : RESIZE_LINE_PILL.resting,
		RESIZE_LINE_PILL.focus,
	].join(" ");
}

/**
 * Upstream's `Ai` on edge handles (the sidebar's `.dframe-resize-handle`, the file columns): at rest
 * the handle's inner 37.5% is clipped away so it never covers the panel's content, mirrored in RTL.
 */
export const RESIZE_HANDLE_HALF_CLIP_CLASS =
	"[clip-path:inset(0_0_0_37.5%)] [&:where(:root[dir=rtl]_:dir(rtl))]:[clip-path:inset(0_37.5%_0_0)] focus-visible:[clip-path:none]";
