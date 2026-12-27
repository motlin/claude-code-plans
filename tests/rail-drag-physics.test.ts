// @vitest-environment jsdom

import type {Active, ClientRect, Over} from "@dnd-kit/core";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";

import
{
	animateRailDrop,
	lockRailDragToVerticalAxis,
	swallowNextClick,
} from "../src/components/session-rail/rail-drag-physics";

afterEach(() =>
{
	document.documentElement.removeAttribute("data-reduce-motion");
	document.body.replaceChildren();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

function stubReducedMotion(reduce: boolean)
{
	vi.stubGlobal("matchMedia", (query: string) => (
	{
		matches: reduce && query === "(prefers-reduced-motion: reduce)",
		media: query,
	}));
}

function sectionAt(top: number)
{
	const element = document.createElement("section");
	vi.spyOn(element, "getBoundingClientRect").mockReturnValue(
		DOMRect.fromRect(
			{
				x: 0,
				y: top,
				width: 280,
				height: 40,
			},
		),
	);
	const animate = vi.fn<HTMLElement["animate"]>();
	element.animate = animate;
	return {
		element,
		animate,
	};
}

describe("lockRailDragToVerticalAxis", () =>
{
	it("zeroes the horizontal translate and keeps the rest", () =>
	{
		const transform =
		{
			x: 37,
			y: -12,
			scaleX: 1,
			scaleY: 1,
		};
		const result = lockRailDragToVerticalAxis(
			{
				transform,
				active: null as Active | null,
				over: null as Over | null,
				activatorEvent: null,
				activeNodeRect: null as ClientRect | null,
				containerNodeRect: null,
				draggingNodeRect: null,
				overlayNodeRect: null,
				scrollableAncestors: [],
				scrollableAncestorRects: [],
				windowRect: null,
			},
		);
		expect(result).toStrictEqual(
			{
				x: 0,
				y: -12,
				scaleX: 1,
				scaleY: 1,
			},
		);
	});
});

describe("swallowNextClick", () =>
{
	/** Clicks a button and says whether the click was prevented and whether it reached the button. */
	function click()
	{
		const button = document.createElement("button");
		document.body.append(button);
		const onClick = vi.fn<() => void>();
		button.addEventListener("click", onClick);
		const event = new MouseEvent(
			"click",
			{
				bubbles: true,
				cancelable: true,
			},
		);
		button.dispatchEvent(event);
		return {
			prevented: event.defaultPrevented,
			reached: onClick.mock.calls.length === 1,
		};
	}
	const swallowed =
	{
		prevented: true,
		reached: false,
	};
	const passed =
	{
		prevented: false,
		reached: true,
	};
	const keydown = (key: string) =>
		new KeyboardEvent(
			"keydown",
			{
				key,
				bubbles: true,
			},
		);

	it("prevents and stops only the next click", () =>
	{
		swallowNextClick(window);
		expect([click(), click()]).toStrictEqual([swallowed, passed]);
	});

	it("is disarmed by a pointer press, Enter or Space, and by no other key", () =>
	{
		const clickAfter = (event: Event) =>
		{
			swallowNextClick(window);
			document.body.dispatchEvent(event);
			return click();
		};
		expect(
			{
				pointerdown: clickAfter(
					new PointerEvent(
						"pointerdown",
						{
							bubbles: true,
						},
					),
				),
				enter: clickAfter(keydown("Enter")),
				space: clickAfter(keydown(" ")),
				escape: clickAfter(keydown("Escape")),
				letter: clickAfter(keydown("a")),
			},
		).toStrictEqual(
			{
				pointerdown: passed,
				enter: passed,
				space: passed,
				escape: swallowed,
				letter: swallowed,
			},
		);
	});
});

describe("animateRailDrop", () =>
{
	it("slides the section from its drop point over 200ms", () =>
	{
		stubReducedMotion(false);
		const {element, animate} = sectionAt(120);
		animateRailDrop(element, 160);
		expect(animate.mock.calls).toStrictEqual([
			[
				[
					{
						transform: "translate3d(0,40px,0)",
					},
					{
						transform: "translate3d(0,0,0)",
					},
				],
				{
					duration: 200,
					easing: "ease",
				},
			],
		]);
	});

	it("skips under reduced motion", () =>
	{
		stubReducedMotion(true);
		const {element, animate} = sectionAt(120);
		animateRailDrop(element, 160);
		expect(animate.mock.calls).toStrictEqual([]);
	});

	it("skips under html[data-reduce-motion=true] with no OS preference", () =>
	{
		stubReducedMotion(false);
		document.documentElement.setAttribute("data-reduce-motion", "true");
		const {element, animate} = sectionAt(120);
		animateRailDrop(element, 160);
		expect(animate.mock.calls).toStrictEqual([]);
	});

	it("skips a sub-pixel move", () =>
	{
		stubReducedMotion(false);
		const {element, animate} = sectionAt(120);
		animateRailDrop(element, 120.5);
		expect(animate.mock.calls).toStrictEqual([]);
	});
});
