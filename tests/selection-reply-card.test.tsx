// @vitest-environment jsdom

import {act, cleanup, fireEvent, render, screen} from "@testing-library/react";
import {useState} from "react";
import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {SelectionCommentCard, type SelectionCommentCardProps} from "../src/components/selection-comment-card";

interface Rect
{
	left: number;
	top: number;
	width: number;
	height: number;
}

function domRect({left, top, width, height}: Rect): DOMRect
{
	return {
		left,
		top,
		width,
		height,
		x: left,
		y: top,
		right: left + width,
		bottom: top + height,
		toJSON: () => ({}),
	};
}

const CARD_HEIGHT = 60;
let lineRects: Rect[] = [];
let registry = new Map<string, Set<AbstractRange>>();

beforeEach(() =>
{
	registry = new Map();
	vi.stubGlobal(
		"Highlight",
		class extends Set<AbstractRange>
		{
			constructor(...ranges: AbstractRange[])
			{
				super(ranges);
			}
		},
	);
	Object.defineProperty(
		CSS,
		"highlights",
		{
			configurable: true,
			value: registry,
		},
	);
	vi.stubGlobal("innerWidth", 1200);
	vi.stubGlobal("innerHeight", 800);
	lineRects = [
		{
			left: 300,
			top: 400,
			width: 200,
			height: 20,
		},
		{
			left: 300,
			top: 420,
			width: 100,
			height: 20,
		},
	];
	Object.defineProperty(
		Range.prototype,
		"getClientRects",
		{
			configurable: true,
			value: () => lineRects.map(domRect),
		},
	);
	vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement)
	{
		return this.getAttribute("role") === "dialog" ? CARD_HEIGHT : 0;
	});
});

afterEach(() =>
{
	cleanup();
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	Reflect.deleteProperty(CSS, "highlights");
	Reflect.deleteProperty(Range.prototype, "getClientRects");
	document.body.replaceChildren();
});

function boundary(): HTMLElement
{
	const element = document.createElement("div");
	element.getBoundingClientRect = () =>
		domRect(
			{
				left: 0,
				top: 0,
				width: 1200,
				height: 800,
			},
		);
	document.body.append(element);
	return element;
}

function replyRange(): Range
{
	const paragraph = document.createElement("p");
	paragraph.textContent = QUOTED;
	document.body.append(paragraph);
	const range = document.createRange();
	range.selectNodeContents(paragraph);
	return range;
}

const QUOTED = "Hermit crabs live in tide pools.";

/** One range over a paragraph inside one boundary, kept across renders, with timers and frames under the test's control. */
function mountedRange():
{
	range: Range;
	boundary: HTMLElement;
	paragraph: HTMLElement;
}
{
	vi.useFakeTimers();
	vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
	{
		callback(0);
		return 0;
	});
	const range = replyRange();
	const paragraph = range.startContainer;
	if (!(paragraph instanceof HTMLElement)) throw new Error("no paragraph");
	const element = boundary();
	element.append(paragraph);
	range.selectNodeContents(paragraph);
	return {
		range,
		boundary: element,
		paragraph,
	};
}

/** Puts the boundary in a session scroller from 50px to 750px, over a sticky composer dock of the given height. */
function insideSessionScroller(
	content: HTMLElement,
	dockHeight: number,
):
{
	setDockHeight: (height: number) => void;
}
{
	let height = dockHeight;
	const scroller = document.createElement("div");
	scroller.style.overflowY = "auto";
	scroller.getBoundingClientRect = () =>
		domRect(
			{
				left: 0,
				top: 50,
				width: 1200,
				height: 700,
			},
		);
	const dock = document.createElement("div");
	dock.setAttribute("data-session-footer", "");
	dock.style.position = "sticky";
	dock.getBoundingClientRect = () =>
		domRect(
			{
				left: 0,
				top: 750 - height,
				width: 1200,
				height,
			},
		);
	document.body.append(scroller);
	scroller.append(content, dock);
	const resized = new Set<() => void>();
	vi.stubGlobal(
		"ResizeObserver",
		class
		{
			readonly #callback: () => void;

			constructor(callback: () => void)
			{
				this.#callback = callback;
			}

			observe(target: Element)
			{
				if (target === dock) resized.add(this.#callback);
			}

			disconnect()
			{
				resized.delete(this.#callback);
			}
		},
	);
	return {
		setDockHeight: (next) =>
		{
			height = next;
			act(() =>
			{
				for (const notify of resized) notify();
			});
		},
	};
}

/** Puts the boundary in a session scroller that can hold a band layer, which jsdom lays out from (100, 50). */
function insideContainedScroller({range, boundary: content, paragraph}: ReturnType<typeof mountedRange>): HTMLElement
{
	const scroller = document.createElement("div");
	scroller.setAttribute("data-session-scrollport", "");
	document.body.append(scroller);
	scroller.append(content);
	// Moving the boundary collapsed the range.
	range.selectNodeContents(paragraph);
	const computedStyle = window.getComputedStyle.bind(window);
	vi.spyOn(window, "getComputedStyle").mockImplementation((element) =>
	{
		const style = computedStyle(element);
		if (element === scroller)
			Object.defineProperty(
				style,
				"contain",
				{
					configurable: true,
					value: "strict",
				},
			);
		return style;
	});
	const boxOf = Element.prototype.getBoundingClientRect;
	vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element)
	{
		return this.classList.contains("epitaxy-selection-band-layer")
			? domRect(
					{
						left: 100,
						top: 50,
						width: 0,
						height: 0,
					},
				)
			: boxOf.call(this);
	});
	return scroller;
}

/** The band layers in the scroller, their strips, and the names of the registered highlights. */
function painted(scroller: HTMLElement):
{
	layers: string[];
	highlights: string[];
}
{
	return {
		layers: Array.from(scroller.querySelectorAll(".epitaxy-selection-band-layer"), (layer) => layer.outerHTML),
		highlights: [...registry.keys()],
	};
}

function bandLayer(...strips: string[]): string
{
	const children = strips.map((style) => `<div style="${style}"></div>`).join("");
	return `<div class="epitaxy-selection-band-layer" aria-hidden="true" style="contain: layout;">${children}</div>`;
}

function lineAt(top: number): Rect[]
{
	return [
		{
			left: 300,
			top,
			width: 200,
			height: 20,
		},
	];
}

/** Lets the mutation observer report, then moves the clock. */
async function advance(milliseconds: number): Promise<void>
{
	await act(async () =>
	{
		await vi.advanceTimersByTimeAsync(milliseconds);
	});
}

function placement():
{
	transform: string;
	opacity: string;
	pointerEvents: string;
}
{
	const {transform, opacity, pointerEvents} = dialog().style;
	return {
		transform,
		opacity,
		pointerEvents,
	};
}

function placedAt(x: number, y: number): ReturnType<typeof placement>
{
	return {
		transform: `translate(${x}px, ${y}px) translateX(-50%)`,
		opacity: "",
		pointerEvents: "",
	};
}

function ReplyCard(props: Partial<SelectionCommentCardProps>)
{
	const [value, setValue] = useState("");
	return (
		<SelectionCommentCard
			range={replyRange()}
			selectedText="Hermit crabs live in tide pools."
			boundary={boundary()}
			value={value}
			onChange={setValue}
			onSave={() =>
			{
			}}
			onClose={() =>
			{
			}}
			side="above"
			highlightName="reply-selection"
			quote="Hermit crabs live in tide pools."
			inputLabel="Reply"
			placeholder="Reply to Claude"
			saveLabel="Add to prompt"
			submitWhenEmpty
			{...props}
		/>
	);
}

function dialog(): HTMLElement
{
	const found = document.querySelector<HTMLElement>('[role="dialog"][aria-label="Comment on selection"]');
	if (found === null) throw new Error("no card");
	return found;
}

function textarea(): HTMLTextAreaElement
{
	return screen.getByRole<HTMLTextAreaElement>(
		"textbox",
		{
			name: "Reply",
		},
	);
}

describe("selection comment card, reply mode", () =>
{
	it("renders upstream's reply card: draggable-none 320px shell, line-clamped quote, Reply textarea, enabled Add to prompt", () =>
	{
		render(<ReplyCard />);
		const quote = dialog().querySelector("blockquote");
		const save = screen.getByRole<HTMLButtonElement>(
			"button",
			{
				name: "Add to prompt",
			},
		);

		expect(
			{
				draggableNone: dialog().classList.contains("draggable-none"),
				width: dialog().classList.contains("w-[320px]"),
				quoteClass: quote?.className,
				quoteText: quote?.textContent,
				placeholder: textarea().placeholder,
				focused: document.activeElement === textarea(),
				saveDisabled: save.disabled,
				shortcut: save.getAttribute("aria-keyshortcuts"),
				highlighted: registry.has("reply-selection"),
				planHighlighted: registry.has("plan-selection"),
			},
		).toStrictEqual(
			{
				draggableNone: true,
				width: true,
				quoteClass:
					"line-clamp-2 border-s-2 border-strong ps-sm font-normal text-muted-as-secondary [overflow-wrap:anywhere]",
				quoteText: "Hermit crabs live in tide pools.",
				placeholder: "Reply to Claude",
				focused: true,
				saveDisabled: false,
				shortcut: "Enter",
				highlighted: true,
				planHighlighted: false,
			},
		);
	});

	it("clears its highlight on close", () =>
	{
		const {unmount} = render(<ReplyCard />);
		unmount();

		expect(registry.has("reply-selection")).toBe(false);
	});

	it("paints one strip per line behind the text, follows the text, and cleans up on close", () =>
	{
		const anchor = mountedRange();
		const scroller = insideContainedScroller(anchor);
		const {unmount} = render(<ReplyCard range={anchor.range} boundary={anchor.boundary} />);
		const layer = scroller.lastElementChild;
		const strips = [...(layer?.children ?? [])];
		const opened = painted(scroller);
		lineRects = lineRects.map((rect) => (
		{
			...rect,
			top: rect.top - 30.126,
		}));
		fireEvent.scroll(window);
		const scrolled = painted(scroller);
		const reused = strips.map((strip, index) => strip === scroller.lastElementChild?.children[index]);
		anchor.paragraph.replaceChildren("Octopus");
		fireEvent.scroll(window);
		const lost = painted(scroller);
		anchor.paragraph.replaceChildren(QUOTED);
		vi.advanceTimersByTime(250);
		fireEvent.scroll(window);
		const found = painted(scroller);
		unmount();

		expect(
			{
				opened,
				scrolled,
				reused,
				lost,
				found,
				closed: painted(scroller),
			},
		).toStrictEqual(
			{
				opened:
				{
					layers: [
						bandLayer(
							"left:200.00px;top:350.00px;width:200.00px;height:20.00px",
							"left:200.00px;top:370.00px;width:100.00px;height:20.00px",
						),
					],
					highlights: ["reply-selection-text"],
				},
				scrolled:
				{
					layers: [
						bandLayer(
							"left:200.00px;top:319.87px;width:200.00px;height:20.00px",
							"left:200.00px;top:339.87px;width:100.00px;height:20.00px",
						),
					],
					highlights: ["reply-selection-text"],
				},
				reused: [true, true],
				lost:
				{
					layers: [bandLayer()],
					highlights: ["reply-selection-text"],
				},
				found: scrolled,
				closed:
				{
					layers: [],
					highlights: [],
				},
			},
		);
	});

	it("falls back to the plain highlight for good over a solid background, but not because its pane was hidden", () =>
	{
		const anchor = mountedRange();
		const scroller = insideContainedScroller(anchor);
		render(<ReplyCard range={anchor.range} boundary={anchor.boundary} />);
		const opened = painted(scroller);
		const banded: typeof opened =
		{
			layers: [
				bandLayer(
					"left:200.00px;top:350.00px;width:200.00px;height:20.00px",
					"left:200.00px;top:370.00px;width:100.00px;height:20.00px",
				),
			],
			highlights: ["reply-selection-text"],
		};
		const paintAfter = (change: () => void) =>
		{
			change();
			fireEvent.scroll(window);
			return painted(scroller);
		};

		expect(
			{
				opened,
				paneHidden: paintAfter(() =>
				{
					scroller.hidden = true;
					scroller.style.visibility = "hidden";
				}),
				paneShown: paintAfter(() =>
				{
					scroller.hidden = false;
					scroller.style.visibility = "";
				}),
				solid: paintAfter(() =>
				{
					anchor.paragraph.style.backgroundColor = "rgb(255, 255, 255)";
				}),
				clearAgain: paintAfter(() =>
				{
					anchor.paragraph.style.backgroundColor = "";
				}),
			},
		).toStrictEqual(
			{
				opened: banded,
				paneHidden: banded,
				paneShown: banded,
				solid:
				{
					layers: [],
					highlights: ["reply-selection"],
				},
				clearAgain:
				{
					layers: [],
					highlights: ["reply-selection"],
				},
			},
		);
	});

	it("paints nothing while editing an existing comment", () =>
	{
		const anchor = mountedRange();
		const scroller = insideContainedScroller(anchor);
		render(<ReplyCard range={anchor.range} boundary={anchor.boundary} onDelete={() => undefined} />);

		expect(painted(scroller)).toStrictEqual(
			{
				layers: [],
				highlights: [],
			},
		);
	});

	it("sits 8px above the first line when there is room", () =>
	{
		render(<ReplyCard />);

		expect(dialog().style.transform).toBe(`translate(400px, ${400 - 8 - CARD_HEIGHT}px) translateX(-50%)`);
	});

	it("drops 8px below the last line without room above, centred on it, and holds that side", () =>
	{
		lineRects = [
			{
				left: 300,
				top: 30,
				width: 200,
				height: 20,
			},
			{
				left: 300,
				top: 50,
				width: 100,
				height: 20,
			},
		];
		vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
		{
			callback(0);
			return 0;
		});
		render(<ReplyCard />);
		const below = dialog().style.transform;
		lineRects = lineRects.map((rect) => (
		{
			...rect,
			top: rect.top + 300,
		}));
		fireEvent.scroll(window);

		expect(
			{
				below,
				held: dialog().style.transform,
			},
		).toStrictEqual(
			{
				below: "translate(350px, 78px) translateX(-50%)",
				held: "translate(350px, 378px) translateX(-50%)",
			},
		);
	});

	it("finds its text again after a re-render, repaints it there and leaves a newer window selection alone", () =>
	{
		const {paragraph, ...anchor} = mountedRange();
		render(<ReplyCard {...anchor} />);
		const opened = placement();
		const other = document.createElement("p");
		other.textContent = "Octopus";
		document.body.append(other);
		document.getSelection()?.selectAllChildren(other);
		const replacement = document.createTextNode(QUOTED);
		paragraph.replaceChildren(replacement);
		fireEvent.scroll(window);

		expect(
			{
				opened,
				found: placement(),
				painted: Array.from(registry.get("reply-selection") ?? [], (range) => (
				{
					text: range instanceof Range ? range.toString() : null,
					inReplacement: range.startContainer === replacement,
				})),
				windowSelection: document.getSelection()?.toString(),
			},
		).toStrictEqual(
			{
				opened: placedAt(400, 332),
				found: placedAt(400, 332),
				painted: [
					{
						text: QUOTED,
						inReplacement: true,
					},
				],
				windowSelection: "Octopus",
			},
		);
	});

	it("stays centred at its last height with its draft and focus when its text is gone", () =>
	{
		const {paragraph, ...anchor} = mountedRange();
		render(<ReplyCard {...anchor} />);
		fireEvent.change(
			textarea(),
			{
				target:
				{
					value: "Which pools?",
				},
			},
		);
		paragraph.replaceChildren("Octopus");
		fireEvent.scroll(window);

		expect(
			{
				lost: placement(),
				draft: textarea().value,
				focused: document.activeElement === textarea(),
			},
		).toStrictEqual(
			{
				lost: placedAt(600, 332),
				draft: "Which pools?",
				focused: true,
			},
		);
	});

	it("opens at the top of the pane on a range that is already lost, but stays hidden in a hidden pane", () =>
	{
		const {paragraph, ...anchor} = mountedRange();
		paragraph.replaceChildren("Octopus");
		const {unmount} = render(<ReplyCard {...anchor} />);
		const shown = placement();
		unmount();
		const hiddenPane = document.createElement("div");
		hiddenPane.hidden = true;
		document.body.append(hiddenPane);
		hiddenPane.append(anchor.boundary);
		anchor.range.selectNodeContents(paragraph);
		anchor.range.collapse();
		render(<ReplyCard {...anchor} />);

		expect(
			{
				shown,
				hidden: placement(),
			},
		).toStrictEqual(
			{
				shown: placedAt(600, 8),
				hidden:
				{
					transform: "",
					opacity: "0",
					pointerEvents: "none",
				},
			},
		);
	});

	it("stays between the title bar and the composer dock, and keeps its top edge in view when there is no room", () =>
	{
		const {paragraph, ...anchor} = mountedRange();
		const {setDockHeight} = insideSessionScroller(anchor.boundary, 100);
		// Moving the boundary collapsed the range.
		anchor.range.selectNodeContents(paragraph);
		render(<ReplyCard {...anchor} />);
		const scrollTextTo = (top: number) =>
		{
			lineRects = lineAt(top);
			fireEvent.scroll(window);
			return placement();
		};
		const underTitleBar = scrollTextTo(60);
		const overDock = scrollTextTo(740);
		paragraph.replaceChildren("Octopus");
		fireEvent.scroll(window);
		const lost = placement();
		setDockHeight(300);
		const tallerDock = placement();
		setDockHeight(690);

		expect(
			{
				underTitleBar,
				overDock,
				lost,
				tallerDock,
				noRoom: placement(),
			},
		).toStrictEqual(
			{
				underTitleBar: placedAt(400, 50 + 8),
				// The dock's top, the 56px its scroll-to-bottom pill takes, and the 8px inset.
				overDock: placedAt(400, 750 - 100 - 56 - 8 - CARD_HEIGHT),
				lost: placedAt(600, 750 - 100 - 56 - 8 - CARD_HEIGHT),
				tallerDock: placedAt(600, 750 - 300 - 56 - 8 - CARD_HEIGHT),
				noRoom: placedAt(600, 8),
			},
		);
	});

	it("stays inside a pane that scrolls itself, above the message box floating over its foot", () =>
	{
		const {paragraph: _paragraph, ...anchor} = mountedRange();
		anchor.boundary.style.overflowY = "auto";
		anchor.boundary.getBoundingClientRect = () =>
			domRect(
				{
					left: 0,
					top: 100,
					width: 1200,
					height: 400,
				},
			);
		lineRects = lineAt(460);
		render(<ReplyCard {...anchor} side="below" />);
		const flipped = placement();
		const scrollTextTo = (top: number) =>
		{
			lineRects = lineAt(top);
			fireEvent.scroll(window);
			return placement();
		};
		const above = scrollTextTo(20);
		const under = scrollTextTo(700);
		anchor.boundary.style.setProperty("scroll-padding-bottom", "92px");

		expect(
			{
				flipped,
				above,
				under,
				underFloatingBox: scrollTextTo(700),
			},
		).toStrictEqual(
			{
				flipped: placedAt(400, 460 - 8 - CARD_HEIGHT),
				above: placedAt(400, 100 + 8),
				under: placedAt(400, 500 - 8 - CARD_HEIGHT),
				underFloatingBox: placedAt(400, 500 - 92 - 8 - CARD_HEIGHT),
			},
		);
	});

	it("searches at most once per 250ms, and again by itself only when an event asked for it meanwhile", async () =>
	{
		const {paragraph, ...anchor} = mountedRange();
		const reanchor = vi.fn<(selectedText: string) => Range | null>(() => null);
		render(<ReplyCard {...anchor} reanchor={reanchor} />);
		paragraph.replaceChildren();
		fireEvent.scroll(window);
		fireEvent.scroll(window);
		const withinWait = reanchor.mock.calls.length;
		await advance(250);
		const afterWait = reanchor.mock.calls.length;
		await advance(1000);

		expect(
			{
				withinWait,
				afterWait,
				idle: reanchor.mock.calls,
			},
		).toStrictEqual(
			{
				withinWait: 1,
				afterWait: 2,
				idle: [[QUOTED], [QUOTED]],
			},
		);
	});

	it("moves back to its text when the text is mounted again, without a scroll", async () =>
	{
		const {paragraph, ...anchor} = mountedRange();
		const reanchor = vi.fn<(selectedText: string) => Range | null>(() => null);
		render(<ReplyCard {...anchor} reanchor={reanchor} />);
		paragraph.remove();
		fireEvent.scroll(window);
		const lost = placement();
		reanchor.mockImplementation(() =>
		{
			const range = document.createRange();
			range.selectNodeContents(paragraph);
			return range;
		});
		anchor.boundary.append(paragraph);
		await advance(250);

		expect(
			{
				lost,
				back: placement(),
			},
		).toStrictEqual(
			{
				lost: placedAt(600, 332),
				back: placedAt(400, 332),
			},
		);
	});

	it("makes the textarea read-only and Save inert while busy", () =>
	{
		const onSave = vi.fn<SelectionCommentCardProps["onSave"]>();
		render(<ReplyCard busy onSave={onSave} />);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Add to prompt",
				},
			),
		);

		expect(
			{
				readOnly: textarea().readOnly,
				saves: onSave.mock.calls.length,
			},
		).toStrictEqual(
			{
				readOnly: true,
				saves: 0,
			},
		);
	});

	it("submits on Enter even when blank, and sends the chord to onChordSubmit", () =>
	{
		const onSave = vi.fn<SelectionCommentCardProps["onSave"]>();
		const onChordSubmit = vi.fn<(text: string) => void>();
		render(<ReplyCard onSave={onSave} onChordSubmit={onChordSubmit} />);
		fireEvent.keyDown(
			textarea(),
			{
				key: "Enter",
			},
		);
		fireEvent.change(
			textarea(),
			{
				target:
				{
					value: " hi ",
				},
			},
		);
		fireEvent.keyDown(
			textarea(),
			{
				key: "Enter",
				metaKey: true,
			},
		);

		expect(
			{
				saves: onSave.mock.calls,
				chords: onChordSubmit.mock.calls,
			},
		).toStrictEqual(
			{
				saves: [[""]],
				chords: [["hi"]],
			},
		);
	});

	it("restores focus to the previously focused element on close, unless a submit hands focus on", () =>
	{
		const before = document.createElement("button");
		document.body.append(before);
		before.focus();
		const {unmount} = render(<ReplyCard restoreFocus />);
		const moved = document.activeElement === textarea();
		unmount();
		const restored = document.activeElement === before;

		const composer = document.createElement("textarea");
		document.body.append(composer);
		before.focus();
		const focusAfterSubmit = vi.fn<() => void>(() =>
		{
			composer.focus();
		});
		const second = render(<ReplyCard restoreFocus focusAfterSubmit={focusAfterSubmit} />);
		fireEvent.keyDown(
			textarea(),
			{
				key: "Enter",
			},
		);
		second.unmount();

		expect(
			{
				moved,
				restored,
				afterSubmit: document.activeElement === composer,
				calls: focusAfterSubmit.mock.calls.length,
			},
		).toStrictEqual(
			{
				moved: true,
				restored: true,
				afterSubmit: true,
				calls: 1,
			},
		);
	});
});
