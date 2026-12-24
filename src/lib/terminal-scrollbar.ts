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
 * its slider in step with the scrollback, and `globals.css` styles it. Returns the cleanup.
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

	const update = (): void =>
	{
		const {top, height} = sliderMetrics(
			{
				viewportY: terminal.viewportY,
				scrollback: terminal.getScrollbackLength(),
				rows: terminal.rows,
				height: element.clientHeight,
			},
		);
		slider.style.top = `${top}px`;
		slider.style.height = `${height}px`;
	};
	update();
	// Output grows the scrollback without scrolling a terminal that is at the bottom, so renders count too.
	const subscriptions = [terminal.onScroll(update), terminal.onResize(update), terminal.onRender(update)];
	return () =>
	{
		for (const subscription of subscriptions) subscription.dispose();
		lane.remove();
	};
}
