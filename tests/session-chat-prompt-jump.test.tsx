// @vitest-environment jsdom

import {act, cleanup, fireEvent, render} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {SessionChat} from "../src/components/session-chat";
import type {SessionLine} from "../src/lib/sessions";
import {stubSettings} from "./helpers/fake-settings";
import {stubClaudeEvents} from "./helpers/fake-claude-events";

stubSettings(
	{
		codeThemeDark: "github-dark",
	},
);
stubClaudeEvents();

const MAC_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36";
const LIST_TOP = 500;
const ENTRY_HEIGHT = 100;
/** Upstream's flash class list, with the local accent token under reduced motion. */
const FLASH_CLASS =
	"epitaxy-reply-flash-accent pointer-events-none absolute inset-0 -z-[1] animate-code-reply-flash-accent motion-reduce:animate-none motion-reduce:bg-upstream-accent-pressed rounded-card";

class FakeResizeObserver
{
	observe()
	{
	}
	unobserve()
	{
	}
	disconnect()
	{
	}
}

function user(lineIndex: number, content: string, extra: Partial<SessionLine> = {}): SessionLine
{
	return {
		type: "user",
		uuid: `line-${lineIndex}`,
		lineIndex,
		message:
		{
			role: "user",
			content,
		},
		...extra,
	} as SessionLine;
}

function assistant(lineIndex: number): SessionLine
{
	return {
		type: "assistant",
		uuid: `line-${lineIndex}`,
		lineIndex,
		message:
		{
			role: "assistant",
			content: [
				{
					type: "text",
					text: `Fabricated reply ${lineIndex}`,
				},
			],
		},
	};
}

const LINES: SessionLine[] = [
	user(0, "Fabricated first prompt"),
	assistant(1),
	user(
		2,
		"Stop hook feedback: fabricated",
		{
			isMeta: true,
		},
	),
	assistant(3),
	user(4, "Fabricated second prompt"),
	assistant(5),
];

function rect(top: number, height: number): DOMRect
{
	return {
		top,
		bottom: top + height,
		height,
		left: 0,
		right: 800,
		width: 800,
		x: 0,
		y: top,
		toJSON: () => ({}),
	};
}

let scrollTop = 0;
let scrollHeight = 4000;
let frames: FrameRequestCallback[] = [];

function flushFrames()
{
	for (let round = 0; frames.length > 0 && round < 100; round++)
	{
		act(() =>
		{
			const pending = frames;
			frames = [];
			for (const frame of pending) frame(0);
		});
	}
}

/** The list starts at document offset 500 and stacks 100px entries, all of which follow scrollTop. */
function boxOf(element: Element): DOMRect
{
	const listTop = LIST_TOP - scrollTop;
	if (element.getAttribute("data-testid") === "virtualized-transcript") return rect(listTop, 600);
	if (element.getAttribute("data-testid") === "scroller") return rect(0, 600);
	const row = element.closest("[data-transcript-entry-index]");
	if (row !== null && (row === element || row.firstElementChild === element))
	{
		return rect(listTop + Number(row.getAttribute("data-transcript-entry-index")) * ENTRY_HEIGHT, ENTRY_HEIGHT);
	}
	return rect(0, 0);
}

function renderInScroller()
{
	const scrollTops: number[] = [];
	const {container} = render(
		<div
			data-testid="scroller"
			style={
			{
				overflowY: "auto",
			}}
		>
			<SessionChat
				sessionId="fabricated-session"
				lines={LINES}
				toolResultMap={new Map()}
				shouldScrollToEnd={false}
			/>
		</div>,
	);
	const scroller = container.querySelector<HTMLElement>("[data-testid='scroller']");
	if (!scroller) throw new Error("scroller not rendered");
	Object.defineProperties(
		scroller,
		{
			scrollHeight:
			{
				configurable: true,
				get: () => scrollHeight,
			},
			clientHeight:
			{
				configurable: true,
				get: () => 600,
			},
			scrollTop:
			{
				configurable: true,
				get: () => scrollTop,
				set: (value: number) =>
				{
					scrollTop = value;
					scrollTops.push(value);
				},
			},
		},
	);
	const scrollTo = (top: number) =>
	{
		fireEvent.wheel(scroller);
		scrollTop = top;
		fireEvent.scroll(scroller);
		flushFrames();
		scrollTops.length = 0;
	};
	scrollTo(LIST_TOP);
	return {
		container,
		scrollTops,
		scrollTo,
	};
}

/** Every flash in the transcript, with the prompt its bubble holds. */
function flashes(container: HTMLElement)
{
	return [...container.querySelectorAll(".epitaxy-reply-flash-accent")].map((span) =>
	{
		const bubble = span.closest(".user-message-bubble");
		return {
			className: span.className,
			ariaHidden: span.getAttribute("aria-hidden"),
			prompt: bubble?.textContent,
			isolated: bubble?.classList.contains("isolate"),
		};
	});
}

function pressNextPrompt()
{
	act(() =>
	{
		document.body.dispatchEvent(
			new KeyboardEvent(
				"keydown",
				{
					key: "ArrowDown",
					code: "ArrowDown",
					metaKey: true,
					altKey: true,
					bubbles: true,
					cancelable: true,
				},
			),
		);
	});
}

describe("SessionChat prompt jump", () =>
{
	beforeEach(() =>
	{
		scrollTop = 0;
		scrollHeight = 4000;
		frames = [];
		vi.useFakeTimers(
			{
				toFake: ["setTimeout", "clearTimeout"],
			},
		);
		vi.stubGlobal("ResizeObserver", FakeResizeObserver);
		vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => frames.push(frame));
		vi.stubGlobal("cancelAnimationFrame", () => {});
		vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element)
		{
			return boxOf(this);
		});
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue(MAC_UA);
	});

	afterEach(() =>
	{
		cleanup();
		document.documentElement.removeAttribute("data-reduce-motion");
		vi.useRealTimers();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("⌥⌘↓ glides the next user prompt, skipping stop-hook feedback, to 20px below the top and flashes it", () =>
	{
		const {container, scrollTops, scrollTo} = renderInScroller();

		pressNextPrompt();
		flushFrames();

		const flash =
		{
			className: FLASH_CLASS,
			ariaHidden: "true",
			prompt: "Fabricated second prompt",
			isolated: true,
		};
		expect(
			{
				firstWrites: scrollTops.slice(0, 2),
				last: scrollTops.at(-1),
				flashes: flashes(container),
			},
		).toStrictEqual(
			{
				firstWrites: [595, 666.25],
				last: 880,
				flashes: [flash],
			},
		);

		const firstSpan = container.querySelector(".epitaxy-reply-flash-accent");
		scrollTo(600);
		act(() =>
		{
			vi.advanceTimersByTime(1000);
		});
		pressNextPrompt();
		flushFrames();
		act(() =>
		{
			vi.advanceTimersByTime(1199);
		});
		expect(
			{
				last: scrollTops.at(-1),
				remounted: container.querySelector(".epitaxy-reply-flash-accent") !== firstSpan,
				flashes: flashes(container),
			},
		).toStrictEqual(
			{
				last: 880,
				remounted: true,
				flashes: [flash],
			},
		);

		act(() =>
		{
			vi.advanceTimersByTime(1);
		});
		expect(
			{
				flashes: flashes(container),
				isolated: container.querySelectorAll(".user-message-bubble.isolate").length,
			},
		).toStrictEqual(
			{
				flashes: [],
				isolated: 0,
			},
		);
	});

	it("⌥⌘↓ does nothing within 12px of the bottom", () =>
	{
		const {scrollTops, scrollTo} = renderInScroller();
		const landings = [1112, 1113].map((height) =>
		{
			scrollHeight = 4000;
			scrollTo(LIST_TOP);
			scrollHeight = height;
			pressNextPrompt();
			flushFrames();
			return scrollTops.at(-1);
		});
		expect(landings).toStrictEqual([undefined, 513]);
	});

	it("lands there at once under reduced motion", () =>
	{
		document.documentElement.setAttribute("data-reduce-motion", "true");
		const {scrollTops} = renderInScroller();

		pressNextPrompt();
		flushFrames();

		expect(scrollTops).toStrictEqual([880]);
	});
});
