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
