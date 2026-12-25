// @vitest-environment jsdom

import {afterEach, expect, it, vi} from "vite-plus/test";
import {watchSlideSwipe} from "../src/lib/slide-swipe";

/** jsdom's window is 1024px wide. */
const START =
{
	x: 500,
	y: 300,
};

afterEach(() =>
{
	document.body.replaceChildren();
	vi.unstubAllGlobals();
});

function mount(pageScale?: number)
{
	if (pageScale !== undefined)
		vi.stubGlobal(
			"visualViewport",
			Object.assign(
				new EventTarget(),
				{
					scale: pageScale,
				},
			),
		);
	const root = document.createElement("div");
	const dialog = document.createElement("div");
	const strip = document.createElement("div");
	dialog.append(strip);
	root.append(dialog);
	document.body.append(root);
	const captured: number[] = [];
	dialog.setPointerCapture = (pointerId) =>
	{
		captured.push(pointerId);
	};
	const swipes: string[] = [];
	const stop = watchSlideSwipe(strip, root, (direction) =>
	{
		swipes.push(direction);
	});
	const pointer = (type: string, x: number, y: number, init: PointerEventInit = {}) =>
	{
		strip.dispatchEvent(
			new PointerEvent(
				type,
				{
					bubbles: true,
					pointerId: 7,
					pointerType: "touch",
					isPrimary: true,
					clientX: x,
					clientY: y,
					...init,
				},
			),
		);
	};
	/** Whether the touch's compatibility click is suppressed. */
	const touchEnd = () =>
		!strip.dispatchEvent(
			new Event(
				"touchend",
				{
					bubbles: true,
					cancelable: true,
				},
			),
		);
	const styles = () => (
	{
		translate: strip.style.translate,
		transition: strip.style.transition,
	});
	return {
		root,
		dialog,
		captured,
		swipes,
		stop,
		pointer,
		touchEnd,
		styles,
	};
}

const AT_REST =
{
	translate: "",
	transition: "",
};

function following(translate: string)
{
	return {
		translate,
		transition: "none",
	};
}

it.each([
	{
		name: "39px left does nothing",
		dx: -39,
		during: following("-39px"),
		swipes: [],
		clickSuppressed: true,
	},
	{
		name: "40px left",
		dx: -40,
		during: following("-40px"),
		swipes: ["left"],
		clickSuppressed: true,
	},
	{
		name: "40px right",
		dx: 40,
		during: following("40px"),
		swipes: ["right"],
		clickSuppressed: true,
	},
	{
		name: "15px does not lock, so the tap still clicks",
		dx: -15,
	},
	{
		name: "a vertical start",
		dx: -100,
		firstMove:
		{
			x: 0,
			y: 20,
		},
	},
	{
		name: "a mouse pointer",
		dx: -100,
		init:
		{
			pointerType: "mouse",
		},
	},
	{
		name: "a second finger",
		dx: -100,
		init:
		{
			isPrimary: false,
		},
	},
	{
		name: "a start at x=10",
		dx: 100,
		startX: 10,
	},
	{
		name: "a start 10px from the right edge",
		dx: -100,
		startX: 1014,
	},
	{
		name: "a pinch-zoomed page",
		dx: -100,
		pageScale: 2,
		touchAction: "",
	},
])(
	"swipe: $name",
	({
		dx,
		during = AT_REST,
		swipes = [],
		clickSuppressed = false,
		firstMove,
		init,
		startX = START.x,
		pageScale,
		touchAction = "pan-y pinch-zoom",
	}) =>
	{
		const swipe = mount(pageScale);
		swipe.pointer("pointerdown", startX, START.y, init);
		if (firstMove !== undefined) swipe.pointer("pointermove", startX + firstMove.x, START.y + firstMove.y, init);
		swipe.pointer("pointermove", startX + dx, START.y, init);
		const moved = swipe.styles();
		swipe.pointer("pointerup", startX + dx, START.y, init);
		expect(
			{
				touchAction: swipe.dialog.style.touchAction,
				during: moved,
				after: swipe.styles(),
				captured: swipe.captured,
				swipes: swipe.swipes,
				clickSuppressed: swipe.touchEnd(),
			},
		).toStrictEqual(
			{
				touchAction,
				during,
				after: AT_REST,
				captured: during === AT_REST ? [] : [7],
				swipes,
				clickSuppressed,
			},
		);
	},
);

it("drops a swipe when a menu opens, the pointer is cancelled or the watch stops", () =>
{
	const swipe = mount();
	const dragThen = (interrupt: () => void) =>
	{
		swipe.pointer("pointerdown", START.x, START.y);
		swipe.pointer("pointermove", START.x - 50, START.y);
		interrupt();
		const interrupted = swipe.styles();
		swipe.pointer("pointerup", START.x - 60, START.y);
		return interrupted;
	};
	const cancelled = dragThen(() =>
	{
		swipe.pointer("pointercancel", START.x - 50, START.y);
	});
	const menu = document.createElement("div");
	menu.setAttribute("role", "menu");
	const menuOpened = dragThen(() =>
	{
		swipe.root.append(menu);
		swipe.pointer("pointermove", START.x - 60, START.y);
	});
	menu.remove();
	const stopped = dragThen(swipe.stop);
	expect(
		{
			cancelled,
			menuOpened,
			stopped,
			swipes: swipe.swipes,
			touchAction: swipe.dialog.style.touchAction,
		},
	).toStrictEqual(
		{
			cancelled: AT_REST,
			menuOpened: AT_REST,
			stopped: AT_REST,
			swipes: [],
			touchAction: "",
		},
	);
});
