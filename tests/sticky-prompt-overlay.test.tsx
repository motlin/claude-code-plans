// @vitest-environment jsdom
import {readFileSync} from "node:fs";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {act, cleanup, fireEvent, render, screen} from "@testing-library/react";
import {afterEach, beforeEach, describe, expect, it, onTestFinished, vi} from "vite-plus/test";
import {PinnedPromptOverlay, type PinnedPromptCandidate} from "../src/components/pinned-prompt-overlay";
import {StickyPromptOverlay, type StickyPromptCandidate} from "../src/components/sticky-prompt-overlay";
import {fetchEarlierTranscript} from "../src/lib/api/sessions";
import {endFind, runFind} from "../src/lib/find-in-page/store";

vi.mock("../src/lib/api/sessions", () => (
{
	fetchEarlierTranscript: vi.fn<typeof fetchEarlierTranscript>(),
}));

interface Box
{
	top: number;
	bottom: number;
	paddingBottom?: number;
}

class FakeResizeObserver
{
	static callbacks: Array<() => void> = [];
	constructor(callback: () => void)
	{
		FakeResizeObserver.callbacks.push(callback);
	}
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

let frames: FrameRequestCallback[] = [];
function flushFrames()
{
	act(() =>
	{
		const pending = frames;
		frames = [];
		for (const frame of pending) frame(0);
	});
}

function rect(top: number, bottom: number): DOMRect
{
	return {
		top,
		bottom,
		height: bottom - top,
		left: 0,
		right: 800,
		width: 800,
		x: 0,
		y: top,
		toJSON: () => ({}),
	};
}

/** A scroller at viewport top 0 holding transcript rows at the given boxes (keyed by entry index). */
function makeScroller(
	boxes: Map<number, Box>,
	metrics =
	{
		scrollHeight: 4000,
		scrollTop: 1000,
		clientHeight: 600,
	},
)
{
	const scroller = document.createElement("div");
	const content = document.createElement("div");
	scroller.append(content);
	const rows = new Map<number, HTMLElement>();
	const sync = () =>
	{
		for (const [index, box] of boxes)
		{
			let row = rows.get(index);
			if (!row)
			{
				row = document.createElement("div");
				row.dataset["transcriptEntryIndex"] = String(index);
				rows.set(index, row);
			}
			row.style.paddingBottom = `${box.paddingBottom ?? 0}px`;
			row.getBoundingClientRect = () => rect(box.top, box.bottom);
		}
		content.replaceChildren(
			...[...rows.entries()]
				.filter(([index]) => boxes.has(index))
				.toSorted(([a], [b]) => a - b)
				.map(([, row]) => row),
		);
	};
	sync();
	scroller.getBoundingClientRect = () => rect(0, 600);
	Object.defineProperty(
		scroller,
		"offsetParent",
		{
			configurable: true,
			get: () => document.body,
		},
	);
	Object.defineProperty(
		scroller,
		"scrollHeight",
		{
			configurable: true,
			get: () => metrics.scrollHeight,
		},
	);
	Object.defineProperty(
		scroller,
		"clientHeight",
		{
			configurable: true,
			get: () => metrics.clientHeight,
		},
	);
	Object.defineProperty(
		scroller,
		"scrollTop",
		{
			configurable: true,
			get: () => metrics.scrollTop,
		},
	);
	const scrollBy = vi.fn<(options: ScrollToOptions) => void>();
	Object.defineProperty(
		scroller,
		"scrollBy",
		{
			configurable: true,
			value: scrollBy,
		},
	);
	document.body.append(scroller);
	return {
		scroller,
		scrollBy,
		sync,
		metrics,
	};
}

const CANDIDATES: StickyPromptCandidate[] = [
	{
		key: "line-0",
		index: 0,
		text: "first prompt",
	},
	{
		key: "line-4",
		index: 4,
		text: "second prompt",
	},
];

function renderOverlay(
	scroller: Element,
	candidates = CANDIDATES,
	scrollToEntry = vi.fn<(index: number, behavior: ScrollBehavior) => void>(),
	scrollKey = "fabricated-session",
)
{
	const host = document.createElement("div");
	document.body.append(host);
	const utils = render(
		<StickyPromptOverlay
			candidates={candidates}
			scroller={() => scroller}
			scrollKey={scrollKey}
			scrollToEntry={scrollToEntry}
		/>,
		{
			container: host,
		},
	);
	return {
		...utils,
		host,
		scrollToEntry,
	};
}

const button = () =>
	screen.queryByRole(
		"button",
		{
			name: "Scroll to your message",
		},
	);

describe("StickyPromptOverlay (upstream $w)", () =>
{
	beforeEach(() =>
	{
		frames = [];
		FakeResizeObserver.callbacks = [];
		vi.stubGlobal("ResizeObserver", FakeResizeObserver);
		vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => frames.push(frame));
		vi.stubGlobal("cancelAnimationFrame", () => {});
	});
	afterEach(() =>
	{
		cleanup();
		document.body.replaceChildren();
		vi.unstubAllGlobals();
	});

	it("shows a prompt that scrolled fully past the line, with upstream's markup", () =>
	{
		const {scroller} = makeScroller(
			new Map([
				[
					0,
					{
						top: -200,
						bottom: -20,
					},
				],
				[
					4,
					{
						top: 300,
						bottom: 400,
					},
				],
			]),
		);
		const {container} = renderOverlay(scroller);
		expect(container.innerHTML).toBe(
			'<div class="absolute top-0 inset-x-0 z-[12] pointer-events-none draggable-none">' +
				'<div class="epitaxy-transcript-typography chat-column chat-list-column flex justify-start">' +
				'<button type="button" aria-label="Scroll to your message" class="epitaxy-sticky-prompt-clip hide-focus-ring pointer-events-auto max-w-[85%] min-w-0">' +
				'<span class="epitaxy-sticky-prompt-bubble">first prompt</span></button></div></div>',
		);
	});

	it("hides while the latest passed prompt still straddles the line, even past an earlier one", () =>
	{
		const {scroller} = makeScroller(
			new Map([
				[
					0,
					{
						top: -500,
						bottom: -300,
					},
				],
				[
					4,
					{
						top: -100,
						bottom: 40,
					},
				],
			]),
		);
		renderOverlay(scroller);
		expect(button()).toBeNull();
	});

	it("counts the row's bottom padding out of the straddle test", () =>
	{
		const {scroller} = makeScroller(
			new Map([
				[
					0,
					{
						top: -100,
						bottom: 40,
						paddingBottom: 20,
					},
				],
			]),
		);
		renderOverlay(scroller);
		expect(button()?.textContent).toBe("first prompt");
	});

	it("hides within 8px of the bottom", () =>
	{
		const {scroller} = makeScroller(
			new Map([
				[
					0,
					{
						top: -200,
						bottom: -20,
					},
				],
			]),
			{
				scrollHeight: 1608,
				scrollTop: 1000,
				clientHeight: 600,
			},
		);
		renderOverlay(scroller);
		expect(button()).toBeNull();
	});

	it("hides while the scroller is not displayed", () =>
	{
		const {scroller} = makeScroller(
			new Map([
				[
					0,
					{
						top: -200,
						bottom: -20,
					},
				],
			]),
		);
		Object.defineProperty(
			scroller,
			"offsetParent",
			{
				configurable: true,
				get: () => null,
			},
		);
		renderOverlay(scroller);
		expect(button()).toBeNull();
	});

	it("treats an unmounted prompt before the first mounted candidate as passed", () =>
	{
		const {scroller} = makeScroller(
			new Map([
				[
					4,
					{
						top: 300,
						bottom: 400,
					},
				],
			]),
		);
		renderOverlay(scroller);
		expect(button()?.textContent).toBe("first prompt");
	});

	it("stops at an unmounted prompt after the anchor", () =>
	{
		const {scroller} = makeScroller(
			new Map([
				[
					0,
					{
						top: 100,
						bottom: 200,
					},
				],
			]),
		);
		renderOverlay(scroller);
		expect(button()).toBeNull();
	});

	it("scrolls smoothly to the shown prompt on click", () =>
	{
		const {scroller} = makeScroller(
			new Map([
				[
					0,
					{
						top: -200,
						bottom: -20,
					},
				],
			]),
		);
		const {scrollToEntry} = renderOverlay(scroller);
		fireEvent.click(button()!);
		expect(scrollToEntry.mock.calls).toStrictEqual([[0, "smooth"]]);
	});

	it("forwards a wheel over the overlay to the scroller, in lines, unless ctrl is held", () =>
	{
		const {scroller, scrollBy} = makeScroller(
			new Map([
				[
					0,
					{
						top: -200,
						bottom: -20,
					},
				],
			]),
		);
		const forwarded: Array<
		{
			deltaY: number;
			deltaMode: number;
		}> = [];
		scroller.addEventListener("wheel", (event) =>
		{
			forwarded.push(
				{
					deltaY: event.deltaY,
					deltaMode: event.deltaMode,
				},
			);
		});
		renderOverlay(scroller);
		fireEvent.wheel(
			button()!,
			{
				deltaY: 3,
				deltaMode: 1,
			},
		);
		fireEvent.wheel(
			button()!,
			{
				deltaY: 2,
				deltaX: 1,
				deltaMode: 2,
			},
		);
		fireEvent.wheel(
			button()!,
			{
				deltaY: 5,
				deltaMode: 0,
				ctrlKey: true,
			},
		);
		expect(
			{
				scrollBy: scrollBy.mock.calls,
				forwarded,
			},
		).toStrictEqual(
			{
				scrollBy: [
					[
						{
							top: 48,
							left: 0,
						},
					],
					[
						{
							top: 1600,
							left: 800,
						},
					],
				],
				forwarded: [
					{
						deltaY: 3,
						deltaMode: 1,
					},
					{
						deltaY: 2,
						deltaMode: 2,
					},
				],
			},
		);
	});

	it("re-detects when the scroll key changes, with no scroll event", () =>
	{
		const boxes = new Map<number, Box>([
			[
				0,
				{
					top: -200,
					bottom: -20,
				},
			],
		]);
		const {scroller, sync} = makeScroller(boxes);
		const {rerender, scrollToEntry} = renderOverlay(scroller);
		const before = button()?.textContent;
		boxes.set(
			0,
			{
				top: 100,
				bottom: 200,
			},
		);
		sync();
		const overlay = (scrollKey: string) => (
			<StickyPromptOverlay
				candidates={CANDIDATES}
				scroller={() => scroller}
				scrollKey={scrollKey}
				scrollToEntry={scrollToEntry}
			/>
		);
		rerender(overlay("fabricated-session"));
		const sameKey = button()?.textContent;
		rerender(overlay("fabricated-session:loading"));
		expect(
			{
				before,
				sameKey,
				newKey: button(),
			},
		).toStrictEqual(
			{
				before: "first prompt",
				sameKey: "first prompt",
				newKey: null,
			},
		);
	});

	it("keeps the bubble node when the shown prompt changes, and makes a new one after hiding", () =>
	{
		const boxes = new Map<number, Box>([
			[
				0,
				{
					top: -200,
					bottom: -20,
				},
			],
			[
				4,
				{
					top: 300,
					bottom: 400,
				},
			],
		]);
		const {scroller, sync} = makeScroller(boxes);
		const {container} = renderOverlay(scroller);
		const bubbleA = container.querySelector(".epitaxy-sticky-prompt-bubble");
		const scrollTo = (next: Array<[number, Box]>) =>
		{
			for (const [index, box] of next) boxes.set(index, box);
			sync();
			fireEvent.scroll(scroller);
			flushFrames();
		};
		scrollTo([
			[
				0,
				{
					top: -800,
					bottom: -620,
				},
			],
			[
				4,
				{
					top: -200,
					bottom: -20,
				},
			],
		]);
		const bubbleB = container.querySelector(".epitaxy-sticky-prompt-bubble");
		scrollTo([
			[
				0,
				{
					top: 100,
					bottom: 200,
				},
			],
			[
				4,
				{
					top: 300,
					bottom: 400,
				},
			],
		]);
		const hidden = container.querySelector(".epitaxy-sticky-prompt-bubble");
		scrollTo([
			[
				0,
				{
					top: -200,
					bottom: -20,
				},
			],
			[
				4,
				{
					top: 300,
					bottom: 400,
				},
			],
		]);
		const bubbleAgain = container.querySelector(".epitaxy-sticky-prompt-bubble");
		expect(
			{
				sameNode: bubbleB === bubbleA,
				textB: bubbleB?.textContent,
				hidden,
				newNode: bubbleAgain !== null && bubbleAgain !== bubbleA,
			},
		).toStrictEqual(
			{
				sameNode: true,
				textB: "second prompt",
				hidden: null,
				newNode: true,
			},
		);
	});
});

describe("PinnedPromptOverlay (upstream Ga + Ha)", () =>
{
	/** The copy's laid-out height: 20px gap, a 57px bubble, 20px fade. */
	const COPY_HEIGHT = 97;
	const prose = (text: string, pastes: string | null = null): PinnedPromptCandidate["content"] => (
	{
		kind: "prose",
		pieces: [
			{
				kind: "text",
				text,
			},
		],
		pastes,
	});
	const PROMPTS: PinnedPromptCandidate[] = [
		{
			key: "line-0",
			index: 0,
			content: prose("first prompt"),
			opensTurn: true,
		},
		{
			key: "line-3",
			index: 3,
			content: prose("second prompt"),
			opensTurn: true,
		},
	];
	const READING_FIRST_REPLY: Array<[number, Box]> = [
		[
			0,
			{
				top: -100,
				bottom: 10,
			},
		],
		[
			1,
			{
				top: 10,
				bottom: 400,
			},
		],
		[
			3,
			{
				top: 400,
				bottom: 500,
			},
		],
	];
	let touch = false;

	beforeEach(() =>
	{
		frames = [];
		touch = false;
		vi.stubGlobal("ResizeObserver", FakeResizeObserver);
		vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => frames.push(frame));
		vi.stubGlobal("cancelAnimationFrame", () => {});
		vi.stubGlobal("matchMedia", (query: string) => (
		{
			matches: touch && query === "(pointer: coarse), (hover: none)",
		}));
		vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(COPY_HEIGHT);
	});
	afterEach(() =>
	{
		endFind();
		cleanup();
		document.body.replaceChildren();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	function renderPinned(
		boxes = new Map(READING_FIRST_REPLY),
		candidates = PROMPTS,
		{sessionId, hasEarlier} =
		{
			sessionId: "fabricated-session",
			hasEarlier: false,
		},
	)
	{
		const made = makeScroller(boxes);
		const {scroller, sync} = made;
		scroller.style.lineHeight = "19px";
		const region = document.createElement("div");
		region.dataset["epitaxyTranscriptRegion"] = "";
		const host = document.createElement("div");
		region.append(scroller, host);
		document.body.append(region);
		const scrollToEntry = vi.fn<(index: number, behavior: ScrollBehavior) => void>();
		const utils = render(
			<QueryClientProvider client={new QueryClient()}>
				<PinnedPromptOverlay
					candidates={candidates}
					scroller={() => scroller}
					scrollKey="fabricated-session"
					sessionId={sessionId}
					hasEarlier={hasEarlier}
					oldestKey="line-1"
					scrollToEntry={scrollToEntry}
				/>
			</QueryClientProvider>,
			{
				container: host,
			},
		);
		const copy = () => host.querySelector<HTMLElement>("[data-pinned-prompt]");
		const state = () => (
		{
			room: scroller.getAttribute("data-pinned-prompt-room"),
			end: region.style.getPropertyValue("--epitaxy-sticky-prompt-end"),
			visible: copy()?.style.visibility,
			text: copy()?.querySelector("[inert]")?.textContent,
		});
		const scroll = (next: Array<[number, Box]> = []) =>
		{
			for (const [index, box] of next) boxes.set(index, box);
			sync();
			fireEvent.scroll(scroller);
			flushFrames();
			return state();
		};
		return {
			...utils,
			...made,
			host,
			scrollToEntry,
			copy,
			state,
			scroll,
		};
	}

	/** The scroll-margin-top of each globals.css rule that matches `element`. jsdom can't compute `lh`, so as written. */
	const landingRoom = (element: Element) =>
		[
			...readFileSync("src/styles/globals.css", "utf8")
				.replaceAll(/\/\*[\s\S]*?\*\//g, "")
				.matchAll(/([^{};]+)\{[^{}]*?\bscroll-margin-top:\s*([^;}]+)/g),
		]
			.filter(([, selector]) => element.matches(selector!.trim()))
			.map(([, , value]) => value);

	/** An element's own tag, without what is inside it. */
	const shell = (element: Element) => element.outerHTML.replace(element.innerHTML, "");
	const SHOWN =
	{
		room: "99",
		end: "119px",
		visible: "visible",
		text: "first prompt",
	};
	const HIDDEN =
	{
		...SHOWN,
		end: "",
		visible: "",
	};

	it("pins the turn's prompt with upstream's markup, scrolls back to it, and cleans up", () =>
	{
		const {host, copy, scroller, scrollToEntry, scrollBy, state, unmount} = renderPinned();
		const shown = state();
		const root = copy()!;
		const words = root.querySelector("[inert]")!;
		const presentation = words.closest('[role="presentation"]')!;
		const markup =
		{
			root: shell(root),
			folded: words.getAttribute("data-folded"),
			words: words.className,
			presentation: shell(presentation),
			bubble: words.parentElement?.parentElement?.getAttribute("data-cds"),
		};
		fireEvent.click(root.querySelector('span[role="presentation"]')!);
		const keepsFocus = !fireEvent.mouseDown(presentation);
		fireEvent.wheel(
			presentation,
			{
				deltaY: 30,
			},
		);
		unmount();
		expect(
			{
				shown,
				markup,
				keepsFocus,
				scrolled: scrollToEntry.mock.calls,
				wheeled: scrollBy.mock.calls,
				left: [
					host.innerHTML,
					scroller.hasAttribute("data-pinned-prompt-room"),
					scroller.parentElement?.style.length,
				],
			},
		).toStrictEqual(
			{
				shown: SHOWN,
				markup:
				{
					root: '<div aria-hidden="true" data-find-omitted="" data-pinned-prompt="" class="pointer-events-none invisible absolute inset-x-0 top-0 select-none print:hidden" style="z-index: 10; visibility: visible;"></div>',
					folded: "false",
					words: expect.stringContaining(
						"grid max-h-[3lh] min-w-0 grid-cols-1 gap-2 overflow-hidden text-prose",
					),
					presentation:
						'<div role="presentation" class="pointer-events-auto" style="padding-top: 20px;"></div>',
					bubble: "UserMessage",
				},
				keepsFocus: true,
				scrolled: [[0, "smooth"]],
				wheeled: [
					[
						{
							top: 30,
							left: 0,
						},
					],
				],
				left: ["", false, 0],
			},
		);
	});

	it("follows the scroll: the bubble hands off, the next prompt pushes the copy up, then takes its place", () =>
	{
		const {copy, scroll} = renderPinned();
		const at = (next: Array<[number, Box]>) =>
		{
			const {visible, text} = scroll(next);
			const ground = copy()?.querySelector<HTMLElement>(".inset-x-3");
			return [visible, text, ground?.style.bottom];
		};
		const box = (top: number, bottom: number): Box => (
		{
			top,
			bottom,
		});
		expect(
			{
				bubbleBelowBand: at([[0, box(-20, 90)]]),
				bubbleUnderBand: at([[0, box(-40, 70)]]),
				pushed: at([
					[0, box(-400, -290)],
					[1, box(-290, 60)],
					[3, box(60, 160)],
				]),
				replaced: at([
					[1, box(-390, -40)],
					[3, box(-40, 60)],
				]),
			},
		).toStrictEqual(
			{
				bubbleBelowBand: ["", "first prompt", "0px"],
				bubbleUnderBand: ["visible", "first prompt", "0px"],
				pushed: ["visible", "first prompt", "37px"],
				replaced: ["visible", "second prompt", "0px"],
			},
		);
	});

	it("keeps no copy or landing room on touch, and stays out of the way of an approval card, Find and keyboard focus", () =>
	{
		const {scroller, scroll} = renderPinned();
		const article = document.createElement("div");
		article.setAttribute("role", "article");
		scroller.append(article);
		const landingUnderCopy = landingRoom(article);
		touch = true;
		const onTouch = scroll();
		// None here leaves the feed's own scroll margin, a layered utility, in charge.
		const landingOnTouch = landingRoom(article);
		touch = false;

		const card = document.createElement("div");
		card.dataset["approvalCardRoot"] = "";
		card.getBoundingClientRect = () => rect(100, 200);
		scroller.append(card);
		const underCard = scroll();
		card.remove();

		act(() =>
		{
			runFind("fabricated", true, true);
		});
		const finding = scroll();
		act(endFind);
		const found = scroll();

		const landed = document.createElement("button");
		landed.getBoundingClientRect = () => rect(20, 60);
		vi.spyOn(landed, "matches").mockImplementation((selector) => selector === ":focus-visible");
		scroller.append(landed);
		act(() =>
		{
			landed.focus();
		});
		const focusLanded = scroll();
		fireEvent.wheel(scroller);
		fireEvent.scroll(scroller);
		const scrolledOn = scroll();

		expect(
			{
				landingUnderCopy,
				onTouch,
				landingOnTouch,
				underCard,
				finding,
				found,
				focusLanded: focusLanded.visible,
				scrolledOn: scrolledOn.visible,
			},
		).toStrictEqual(
			{
				landingUnderCopy: ["calc(3lh + 2 * var(--cds-pad-md) + 48px)"],
				onTouch:
				{
					...HIDDEN,
					room: "0",
				},
				landingOnTouch: [],
				underCard: HIDDEN,
				finding: HIDDEN,
				found: SHOWN,
				focusLanded: "",
				scrolledOn: "visible",
			},
		);
	});

	it("skips a prompt that joined the turn, and shows nothing for a turn opened without words", () =>
	{
		const past = new Map<number, Box>([
			[
				0,
				{
					top: -500,
					bottom: -400,
				},
			],
			[
				3,
				{
					top: -300,
					bottom: -200,
				},
			],
			[
				4,
				{
					top: -200,
					bottom: 900,
				},
			],
		]);
		const second = (change: Partial<PinnedPromptCandidate>) =>
			PROMPTS.map((prompt) =>
				prompt.index === 3
					?
						{
							...prompt,
							...change,
						}
					: prompt,
			);
		const joined = renderPinned(
			past,
			second(
				{
					opensTurn: false,
				},
			),
		);
		const joinedState = joined.state();
		joined.unmount();
		const wordless = renderPinned(
			past,
			second(
				{
					content: null,
				},
			),
		);
		expect([joinedState, wordless.state(), wordless.copy()]).toStrictEqual([
			SHOWN,
			{
				room: "99",
				end: "",
				visible: undefined,
				text: undefined,
			},
			null,
		]);
	});

	it("shows a prompt's pastes, quotes, answer or pictures the way upstream does", () =>
	{
		const words = (content: PinnedPromptCandidate["content"], act?: (inert: Element) => void) =>
		{
			const {copy, unmount} = renderPinned(
				undefined,
				PROMPTS.map((prompt) => (
				{
					...prompt,
					content,
				})),
			);
			const root = copy()!;
			const inert = root.querySelector("[inert]")!;
			act?.(inert);
			const seen =
			{
				shell: root.querySelector("[data-cds]")?.getAttribute("data-cds"),
				backed: root.querySelector(".-z-1") !== null,
				parts: [...inert.children].map((part) => [part.className, part.textContent]),
				pictures: [...inert.querySelectorAll("img")].map((image) => image.getAttribute("src")),
			};
			unmount();
			return seen;
		};
		const pictures =
		{
			kind: "attachments",
			images: [
				"data:image/png;base64,AA0=",
				"data:image/png;base64,AA1=",
				"data:image/png;base64,AA2=",
				"data:image/png;base64,AA3=",
			],
		} as const;
		const secondary = "text-prose whitespace-pre-wrap [overflow-wrap:anywhere] text-pretty";
		const quote =
			"cds-attachment-passage min-w-0 border-s-2 border-strong ps-sm text-body text-muted-as-secondary whitespace-pre-wrap [overflow-wrap:anywhere]";
		expect(
			{
				pastes: words(prose("typed words", "pasted words")).parts.at(-1),
				laterQuote: words(
					{
						kind: "prose",
						pieces: [
							{
								kind: "text",
								text: "typed words",
							},
							{
								kind: "quote",
								text: "later quote",
							},
							{
								kind: "text",
								text: "/not-a-command",
							},
						],
						pastes: null,
					},
				).parts.map(([className, text]) => [className === quote, text]),
				quotes: words(
					{
						kind: "quotes",
						lines: ["first quote", "second quote"],
					},
				),
				answer: words(
					{
						kind: "answer",
						text: "Signed in",
					},
				),
				pictures: words(pictures),
				broken: words(pictures, (inert) =>
				{
					for (let round = 0; round < 2; round++)
						for (const image of inert.querySelectorAll("img")) fireEvent.error(image);
				}),
				nameless: words(
					{
						kind: "attachments",
						images: [],
					},
				).parts,
			},
		).toStrictEqual(
			{
				pastes: ["-mt-2 text-secondary", "pasted words"],
				laterQuote: [
					[false, "typed words"],
					[true, "later quote"],
					[false, "/not-a-command"],
				],
				quotes:
				{
					shell: "UserMessage",
					backed: true,
					parts: [
						[quote, "first quote"],
						[quote, "second quote"],
					],
					pictures: [],
				},
				answer:
				{
					shell: "Card",
					backed: false,
					parts: [[`${secondary} text-secondary`, "Signed in"]],
					pictures: [],
				},
				pictures:
				{
					shell: "UserMessage",
					backed: true,
					parts: [["flex h-[3lh] gap-sm", ""]],
					pictures: pictures.images.slice(0, 3),
				},
				broken:
				{
					shell: "UserMessage",
					backed: true,
					parts: [[secondary, "[Image], [Image], [Image], [Image]"]],
					pictures: [],
				},
				nameless: [[secondary, "…"]],
			},
		);
	});

	it("loads earlier pages, ten at most, while the prompt of the turn being read is not loaded", async () =>
	{
		vi.useFakeTimers(
			{
				toFake: ["setTimeout", "clearTimeout"],
			},
		);
		onTestFinished(() =>
		{
			vi.useRealTimers();
		});
		const fetchEarlier = vi.mocked(fetchEarlierTranscript);
		const wait = async (milliseconds: number) => act(async () => vi.advanceTimersByTimeAsync(milliseconds));
		const PAGE_LOAD_MS = 10;
		const waitOutTheCap = async () =>
		{
			for (let page = 0; page < 12; page++)
			{
				await wait(120);
				await wait(PAGE_LOAD_MS);
			}
			return fetchEarlier.mock.calls.length;
		};
		/** The reader is in a reply whose prompt, before row 1, is still on the server. */
		const renderInReply = (sessionId: string, hasEarlier = true) =>
		{
			fetchEarlier.mockReset().mockImplementation(
				async () =>
					new Promise((resolve) =>
					{
						setTimeout(resolve, PAGE_LOAD_MS, "merged");
					}),
			);
			return renderPinned(
				new Map(READING_FIRST_REPLY.slice(1)),
				PROMPTS.slice(1),
				{
					sessionId,
					hasEarlier,
				},
			);
		};

		const paging = renderInReply("fabricated-paging");
		await wait(119);
		const early = fetchEarlier.mock.calls.length;
		await wait(1);
		const first = fetchEarlier.mock.calls.map(([, sessionId]) => sessionId);
		await wait(PAGE_LOAD_MS);
		const capped = await waitOutTheCap();
		const box = (top: number, bottom: number): Box => (
		{
			top,
			bottom,
		});
		paging.scroll([
			[1, box(-900, -500)],
			[3, box(-500, -400)],
		]);
		const pinnedAgain = await waitOutTheCap();
		paging.scroll([
			[1, box(10, 400)],
			[3, box(400, 500)],
		]);
		const afterPin = await waitOutTheCap();
		paging.unmount();

		const failing = renderInReply("fabricated-failing");
		fetchEarlier.mockRejectedValue(new Error("fabricated failure"));
		const failed = await waitOutTheCap();
		failing.unmount();

		const dragging = renderInReply("fabricated-dragging");
		fireEvent.mouseDown(dragging.scroller);
		flushFrames();
		const held = await waitOutTheCap();
		fireEvent.mouseUp(window);
		flushFrames();
		await wait(120);
		const released = fetchEarlier.mock.calls.length;
		dragging.unmount();

		const complete = renderInReply("fabricated-complete", false);
		const nothingEarlier = await waitOutTheCap();
		complete.unmount();

		const above = renderInReply("fabricated-above");
		above.scroll([
			[1, box(-400, 0)],
			[3, box(40, 140)],
		]);
		const atNextPrompt = await waitOutTheCap();

		expect(
			{
				early,
				first,
				capped,
				pinnedAgain,
				afterPin,
				failed,
				held,
				released,
				nothingEarlier,
				atNextPrompt,
			},
		).toStrictEqual(
			{
				early: 0,
				first: ["fabricated-paging"],
				capped: 10,
				pinnedAgain: 10,
				afterPin: 20,
				failed: 1,
				held: 0,
				released: 1,
				nothingEarlier: 0,
				atNextPrompt: 0,
			},
		);
	});
});
