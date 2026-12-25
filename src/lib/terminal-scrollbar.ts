import type {Terminal} from "ghostty-web";
import {TERMINAL_SCROLLBAR_LANE_PX} from "./terminal-fit";

/**
 * Upstream's xterm scrollbar slider colours: cds `--alpha-4` at rest, `--alpha-5` hovered and `--alpha-6` while
 * dragged. They follow the light or dark mode only, whatever the code theme.
 */
export const TERMINAL_SCROLLBAR_SLIDER =
{
	light:
	{
		rest: "rgba(11, 11, 11, 0.35)",
		hover: "rgba(11, 11, 11, 0.5)",
		active: "rgba(11, 11, 11, 0.6)",
	},
	dark:
	{
		rest: "rgba(255, 255, 255, 0.35)",
		hover: "rgba(255, 255, 255, 0.5)",
		active: "rgba(255, 255, 255, 0.6)",
	},
} as const;

const MINIMUM_SLIDER_PX = 20;
const HIDE_AFTER_SCROLL_MS = 500;

/** xterm's slider box within a lane `height` px tall; `viewportY` counts rows scrolled up from the bottom. */
export function sliderMetrics({
	viewportY,
	scrollback,
	rows,
	height,
}: {
	viewportY: number;
	scrollback: number;
	rows: number;
	height: number;
}):
{
	top: number;
	height: number;
}
{
	const sliderHeight = Math.max(MINIMUM_SLIDER_PX, Math.floor((rows * height) / (scrollback + rows)));
	const scrolled = scrollback === 0 ? 0 : 1 - viewportY / scrollback;
	return {
		top: Math.max(0, Math.round((height - sliderHeight) * scrolled)),
		height: sliderHeight,
	};
}

/** ghostty-web's canvas scrollbar, private in its types. */
interface GhosttyScrollbar
{
	/** Stops it painting and releases its mouse listeners, which claim presses near the canvas's right edge. */
	dispose(): void;
}

function isGhosttyScrollbar(value: unknown): value is GhosttyScrollbar
{
	return typeof value === "object" && value !== null && typeof Reflect.get(value, "dispose") === "function";
}

/**
 * Replaces an opened terminal's canvas scrollbar with a DOM lane shaped like xterm's, over the strip
 * `installTerminalFit` keeps free at the right of `element`, the terminal's positioned container. The lane keeps
 * its slider in step with the scrollback, and `globals.css` styles it. As in xterm, it shows while the pointer is
 * over the terminal and briefly after a scroll or output that grows the scrollback, and dragging the slider or
 * pressing the lane scrolls. Returns the cleanup.
 */
export function installTerminalScrollbar(terminal: Terminal, element: HTMLElement): () => void
{
	const ghosttyScrollbar: unknown = Reflect.get(terminal, "scrollbar");
	if (isGhosttyScrollbar(ghosttyScrollbar)) ghosttyScrollbar.dispose();

	const lane = document.createElement("div");
	lane.className = "scrollbar vertical invisible fade";
	lane.setAttribute("role", "presentation");
	lane.setAttribute("aria-hidden", "true");
	Object.assign(
		lane.style,
		{
			position: "absolute",
			width: `${TERMINAL_SCROLLBAR_LANE_PX}px`,
			right: "0",
			top: "0",
			height: "100%",
		},
	);
	const slider = document.createElement("div");
	slider.className = "slider";
	lane.append(slider);
	element.append(lane);

	let pointerOver = false;
	let revealed = false;
	let hideTimer: ReturnType<typeof setTimeout> | undefined;
	/** The slider as a drag found it, so the drag keeps its scale while output grows the scrollback. */
	let drag:
		|
		  {
				clientY: number;
				sliderTop: number;
				rowsPerPixel: number;
		  }
		| undefined;

	const measure = ():
	{
		top: number;
		height: number;
		rowsPerPixel: number;
	} =>
	{
		const scrollback = terminal.getScrollbackLength();
		const height = element.clientHeight;
		const metrics = sliderMetrics(
			{
				viewportY: terminal.viewportY,
				scrollback,
				rows: terminal.rows,
				height,
			},
		);
		return {
			...metrics,
			rowsPerPixel: scrollback / (height - metrics.height),
		};
	};
	const update = (): void =>
	{
		const {top, height} = measure();
		slider.style.top = `${top}px`;
		slider.style.height = `${height}px`;
		const visible = revealed && terminal.getScrollbackLength() > 0;
		lane.className = `scrollbar vertical ${visible ? "visible" : "invisible fade"}`;
	};
	const hide = (): void =>
	{
		if (pointerOver || drag) return;
		revealed = false;
		update();
	};
	const reveal = (): void =>
	{
		revealed = true;
		update();
		clearTimeout(hideTimer);
		if (!pointerOver && !drag) hideTimer = setTimeout(hide, HIDE_AFTER_SCROLL_MS);
	};
	let renderedScrollback = terminal.getScrollbackLength();
	/** Output at the bottom grows the scrollback without an `onScroll`, and xterm reveals its scrollbar for it. */
	const updateOnRender = (): void =>
	{
		const scrollback = terminal.getScrollbackLength();
		if (scrollback === renderedScrollback)
		{
			update();
			return;
		}
		renderedScrollback = scrollback;
		reveal();
	};
	const scrollSliderTo = (top: number, rowsPerPixel: number): void =>
	{
		// scrollToLine counts rows up from the bottom, the slider down from the top.
		terminal.scrollToLine(terminal.getScrollbackLength() - Math.round(top * rowsPerPixel));
	};
	const endDrag = (): void =>
	{
		if (!drag) return;
		drag = undefined;
		slider.classList.remove("active");
		hide();
	};

	const listeners = new AbortController();
	const {signal} = listeners;
	element.addEventListener(
		"mouseover",
		() =>
		{
			pointerOver = true;
			reveal();
		},
		{
			signal,
		},
	);
	element.addEventListener(
		"mouseleave",
		() =>
		{
			pointerOver = false;
			hide();
		},
		{
			signal,
		},
	);
	lane.addEventListener("pointerdown", (event) =>
	{
		// As in xterm, any button jumps, but only the primary one drags.
		if (event.target === lane)
		{
			const {height, rowsPerPixel} = measure();
			scrollSliderTo(event.clientY - lane.getBoundingClientRect().top - height / 2, rowsPerPixel);
		}
		if (event.button !== 0) return;
		// Also keeps the press's mouse events from the terminal, which would select text or report them to the app.
		event.preventDefault();
		const {top, rowsPerPixel} = measure();
		drag =
		{
			clientY: event.clientY,
			sliderTop: top,
			rowsPerPixel,
		};
		slider.classList.add("active");
		lane.setPointerCapture(event.pointerId);
		reveal();
	});
	lane.addEventListener("pointermove", (event) =>
	{
		if (drag) scrollSliderTo(drag.sliderTop + event.clientY - drag.clientY, drag.rowsPerPixel);
	});
	lane.addEventListener("pointerup", endDrag);
	lane.addEventListener("pointercancel", endDrag);
	// The terminal opens the link under a click.
	lane.addEventListener("click", (event) =>
	{
		event.stopPropagation();
	});

	update();
	const subscriptions = [terminal.onScroll(reveal), terminal.onResize(update), terminal.onRender(updateOnRender)];
	return () =>
	{
		for (const subscription of subscriptions) subscription.dispose();
		listeners.abort();
		clearTimeout(hideTimer);
		lane.remove();
	};
}
