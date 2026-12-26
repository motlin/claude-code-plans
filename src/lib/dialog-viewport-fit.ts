import {TEXT_ENTRY_SELECTOR} from "./overlay-focus";

/*
 * Upstream's `l2` (shared-frame): while a text field in a dialog has focus and the phone keyboard covers part of
 * the page, center the dialog in the visible area above the keyboard and cap its height to fit. Without a
 * keyboard the popup gets no inline styles.
 */

/** Upstream `LH`: the visual viewport is this much shorter than the page before it counts as a keyboard. */
const KEYBOARD_MIN_HEIGHT = 120;

/** Upstream `hM`: with less than this visible (a landscape phone) the dialog stays put. */
const MIN_VISIBLE_HEIGHT = 240;

/** Upstream `NZ`: the gap kept around the fitted dialog and the scrolled-to field. */
const GAP = 8;

/** Upstream `jM`: how far from 1 the scale may be before the page counts as pinch-zoomed. */
const SCALE_TOLERANCE = 0.01;

/** Upstream `D0`. */
const BOTTOM_GAP = `max(${GAP}px, env(safe-area-inset-bottom, 0px))`;

/** Upstream `C$`: the properties the fit writes. */
const FIT_PROPERTIES = ["top", "max-height", "min-height"] as const;

/** Upstream `vN`: with one of these set inline, other code positions the popup. */
const POSITION_PROPERTIES = ["bottom", "inset", "translate", "transform"];

interface ViewportMetrics
{
	readonly height: number;
	readonly offsetTop: number;
	readonly scale: number;
}

export interface DialogViewportHost
{
	/** Null or absent in jsdom and older browsers. */
	readonly visualViewport?: (EventTarget & ViewportMetrics) | null;
	readonly document: Document;
	requestAnimationFrame(callback: FrameRequestCallback): number;
	cancelAnimationFrame(frame: number): void;
}

export interface ViewportFit
{
	/** How far the keyboard covers the bottom of the page. */
	inset: number;
	visible: number;
	offset: number;
}

/** Upstream `Pf` and `PO`'s threshold: the visible area above the keyboard, or null without one or when zoomed. */
export function viewportFit({
	clientHeight,
	viewport,
}: {
	clientHeight: number;
	viewport: ViewportMetrics;
}): ViewportFit | null
{
	if (Math.abs(viewport.scale - 1) > SCALE_TOLERANCE) return null;
	const visible = Math.round(viewport.height);
	if (visible >= clientHeight - KEYBOARD_MIN_HEIGHT) return null;
	return {
		inset: Math.max(0, Math.round(clientHeight - (viewport.offsetTop + viewport.height))),
		visible,
		offset: Math.max(0, Math.round(viewport.offsetTop)),
	};
}

/** Upstream `s_`: `top` is the middle of the visible area, since the popup keeps its `-translate-y-1/2`. */
export function fitStyle(fit: ViewportFit | null):
	|
	  {
			top: string;
			maxHeight: string;
	  }
	| undefined
{
	if (fit === null || fit.visible < MIN_VISIBLE_HEIGHT) return undefined;
	return {
		top: `calc(${fit.offset + (fit.visible + GAP) / 2}px - ${BOTTOM_GAP} / 2)`,
		maxHeight: `calc(${fit.visible - GAP}px - ${BOTTOM_GAP})`,
	};
}

/** Upstream `SS`: scroll the focused field into view in each scroller between it and the popup, inclusive. */
function scrollFieldIntoView(popup: HTMLElement, field: Element): void
{
	for (let node = field.parentElement; node !== null; node = node === popup ? null : node.parentElement)
	{
		if (node.scrollHeight <= node.clientHeight) continue;
		const {overflowY} = getComputedStyle(node);
		if (overflowY !== "auto" && overflowY !== "scroll") continue;
		const scroller = node.getBoundingClientRect();
		const target = field.getBoundingClientRect();
		if (target.bottom > scroller.bottom) node.scrollTop += target.bottom - scroller.bottom + GAP;
		else if (target.top < scroller.top) node.scrollTop -= scroller.top - target.top + GAP;
	}
}

type FitProperty = (typeof FIT_PROPERTIES)[number];

interface InlineValue
{
	value: string;
	priority: string;
}

interface AppliedFit
{
	/** The inline values to put back. */
	baseline: Record<FitProperty, InlineValue>;
	/** What the browser reads back for each value the fit wrote; a mismatch means other code wrote since. */
	written: Partial<Record<FitProperty, string>>;
	cap: string;
}

/** Upstream `l2`'s layout effect: writes the fit as `!important` inline styles and restores what was there. */
function createFitWriter(popup: HTMLElement): (fit: ViewportFit | null) => void
{
	const style = popup.style;
	let applied: AppliedFit | null = null;

	const read = (property: FitProperty): InlineValue => (
	{
		value: style.getPropertyValue(property),
		priority: style.getPropertyPriority(property),
	});
	const isOurs = (current: AppliedFit, property: FitProperty) =>
	{
		const {value, priority} = read(property);
		return priority === "important" && value === current.written[property];
	};
	const positionedInline = () => POSITION_PROPERTIES.some((property) => style.getPropertyValue(property) !== "");
	const restore = () =>
	{
		if (applied === null) return;
		for (const property of FIT_PROPERTIES)
		{
			if (!isOurs(applied, property)) continue;
			const {value, priority} = applied.baseline[property];
			style.setProperty(property, value, priority);
		}
		applied = null;
	};

	return (fit) =>
	{
		const next = fitStyle(fit);
		if (next === undefined)
		{
			restore();
			return;
		}
		if (applied === null)
		{
			if (positionedInline() || style.getPropertyValue("top") !== "") return;
			applied =
			{
				baseline:
				{
					top: read("top"),
					"max-height": read("max-height"),
					"min-height": read("min-height"),
				},
				written: {},
				cap: "",
			};
		}
		else
		{
			for (const property of FIT_PROPERTIES)
			{
				if (!isOurs(applied, property)) applied.baseline[property] = read(property);
			}
			if (positionedInline() || applied.baseline.top.value !== "")
			{
				restore();
				return;
			}
		}
		const values: Record<FitProperty, string> =
		{
			top: next.top,
			"max-height": next.maxHeight,
			"min-height": "0px",
		};
		for (const property of FIT_PROPERTIES)
		{
			style.setProperty(property, values[property], "important");
			applied.written[property] = style.getPropertyValue(property);
		}
		if (applied.cap === next.maxHeight) return;
		applied.cap = next.maxHeight;
		const active = popup.ownerDocument.activeElement;
		if (active !== null && active !== popup && popup.contains(active)) scrollFieldIntoView(popup, active);
	};
}

/**
 * Upstream `l2`: follows the visual viewport while a text field in the popup has focus, and after it loses focus
 * until the keyboard is gone, so the dialog doesn't jump as the keyboard slides away.
 */
export function installDialogViewportFit(popup: HTMLElement, host: DialogViewportHost = window): () => void
{
	const viewport = host.visualViewport;
	if (viewport === undefined || viewport === null)
		return () =>
		{
		};
	const writeFit = createFitWriter(popup);
	let tracking = false;
	let frame: number | null = null;
	let fit: ViewportFit | null = null;

	const schedule = () =>
	{
		frame ??= host.requestAnimationFrame(update);
	};
	const stop = () =>
	{
		tracking = false;
		viewport.removeEventListener("resize", schedule);
		viewport.removeEventListener("scroll", schedule);
		if (frame !== null) host.cancelAnimationFrame(frame);
		frame = null;
	};
	const fieldFocused = () =>
	{
		const active = popup.ownerDocument.activeElement;
		return active !== null && popup.contains(active) && active.matches(TEXT_ENTRY_SELECTOR);
	};
	const update = () =>
	{
		frame = null;
		fit = viewportFit(
			{
				clientHeight: host.document.documentElement.clientHeight,
				viewport,
			},
		);
		writeFit(fit);
		if (fit === null && !fieldFocused()) stop();
	};
	const syncFocus = () =>
	{
		if (!fieldFocused())
		{
			if (fit === null) stop();
			return;
		}
		if (tracking) return;
		tracking = true;
		viewport.addEventListener("resize", schedule);
		viewport.addEventListener("scroll", schedule);
		update();
	};

	popup.addEventListener("focusin", syncFocus);
	popup.addEventListener("focusout", syncFocus);
	syncFocus();
	return () =>
	{
		popup.removeEventListener("focusin", syncFocus);
		popup.removeEventListener("focusout", syncFocus);
		stop();
		writeFit(null);
	};
}
