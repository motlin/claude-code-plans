// @vitest-environment jsdom
import {act, cleanup, fireEvent, render, screen} from "@testing-library/react";
import {afterEach, beforeEach, expect, it, vi} from "vite-plus/test";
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

const lines: SessionLine[] = Array.from(
	{
		length: 120,
	},
	(_, index) => (
	{
		type: index % 2 === 0 ? "user" : "assistant",
		uuid: `example-message-${index}`,
		lineIndex: index,
		message:
		{
			role: index % 2 === 0 ? "user" : "assistant",
			content: `Fabricated message ${index}${"\nFabricated line".repeat(19)}`,
		},
	}),
);

// Browser geometry: every row is far shorter than the 315px the virtualizer estimates from its 20 lines.
const ROW_HEIGHT = 60;
const VIEWPORT_HEIGHT = 600;
let scrollPosition = 0;
const nativeScrollTop = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop")!;

/** A long prompt paints at its full height until TruncatedContent's clamp lands in a follow-up render. */
const LONG_PROMPT = "Fabricated long prompt";
const LONG_PROMPT_FULL_HEIGHT = 1266;
const LONG_PROMPT_CLAMPED_HEIGHT = 274;
const TOGGLE_HEIGHT = 24;
/**
 * Whether each mounted row draws the long prompt. Rows are keyed by entry, so a row element always draws the same
 * message, and its text is read once rather than on every scrollTop and getBoundingClientRect the virtualizer makes.
 */
const longPromptRows = new WeakMap<HTMLElement, boolean>();
function rowHeight(row: HTMLElement): number
{
	let longPrompt = longPromptRows.get(row);
	if (longPrompt === undefined)
	{
		longPrompt = row.textContent.includes(LONG_PROMPT);
		longPromptRows.set(row, longPrompt);
	}
	if (!longPrompt) return ROW_HEIGHT;
	return row.querySelector("[data-cds-folded]") ? LONG_PROMPT_CLAMPED_HEIGHT : LONG_PROMPT_FULL_HEIGHT;
}

interface Layout
{
	rows: HTMLElement[];
	/** Each mounted row's height and top within the transcript's content. */
	boxes: Map<
		HTMLElement,
		{
			top: number;
			height: number;
		}
	>;
	height: number;
}
let transcript: HTMLElement | null = null;
/**
 * Lay the transcript out in one walk over its children. The mocked geometry runs for every
 * getBoundingClientRect, so a document-wide selector per call made the file slow enough
 * to hit the test timeout when the full suite loads the machine.
 */
function layout(): Layout
{
	if (!transcript?.isConnected)
	{
		transcript = document.querySelector<HTMLElement>("[data-testid=virtualized-transcript]");
	}
	const rows: HTMLElement[] = [];
	const boxes = new Map<
		HTMLElement,
		{
			top: number;
			height: number;
		}
	>();
	let height = 0;
	for (const child of transcript?.children ?? [])
	{
		if (!(child instanceof HTMLElement)) continue;
		// getAttribute rather than dataset: jsdom camel-cases every attribute name on each dataset read.
		if (child.hasAttribute("data-transcript-spacer"))
		{
			height += Number.parseFloat(child.style.height || "0");
		}
		else if (child.hasAttribute("data-transcript-entry-index"))
		{
			const box =
			{
				top: height,
				height: rowHeight(child),
			};
			rows.push(child);
			boxes.set(child, box);
			height += box.height;
		}
	}
	return {
		rows,
		boxes,
		height,
	};
}
function mountedRows(): HTMLElement[]
{
	return layout().rows;
}
function contentHeight(): number
{
	return layout().height;
}
function clampedPosition(height = contentHeight()): number
{
	return Math.min(scrollPosition, Math.max(0, height - VIEWPORT_HEIGHT));
}
/** A mounted row's viewport top and height. */
function rowBox(
	row: HTMLElement,
	current = layout(),
):
{
	top: number;
	height: number;
}
{
	const box = current.boxes.get(row) ??
	{
		top: 0,
		height: rowHeight(row),
	};
	return {
		top: box.top - clampedPosition(current.height),
		height: box.height,
	};
}
/** Rows the browser would paint inside the viewport, with their viewport boxes. */
function paintedBoxes(): Array<
{
	row: HTMLElement;
	top: number;
	height: number;
}>
{
	const current = layout();
	return current.rows
		.map((row) => (
		{
			row,
			...rowBox(row, current),
		}))
		.filter(({top, height}) => top + height > 0 && top < VIEWPORT_HEIGHT);
}
function paintedRows(): Array<
{
	entry: string;
	top: number;
}>
{
	return paintedBoxes().map(({row, top}) => (
	{
		entry: row.dataset["transcriptEntryIndex"]!,
		top,
	}));
}
/** Viewport pixels showing a spacer rather than a row. */
function blankPixels(): number
{
	const painted = paintedBoxes().map(({top, height}) => Math.min(VIEWPORT_HEIGHT, top + height) - Math.max(0, top));
	return VIEWPORT_HEIGHT - painted.reduce((sum, height) => sum + height, 0);
}

class ControlledResizeObserver
{
	static active = new Set<ControlledResizeObserver>();
	readonly elements = new Set<Element>();
	constructor(readonly callback: ResizeObserverCallback)
	{
		ControlledResizeObserver.active.add(this);
	}
	observe(element: Element)
	{
		this.elements.add(element);
	}
	unobserve(element: Element)
	{
		this.elements.delete(element);
	}
	disconnect()
	{
		ControlledResizeObserver.active.delete(this);
	}
}

function deliverMeasurements()
{
	act(() =>
	{
		for (const observer of ControlledResizeObserver.active)
		{
			const observations = [...observer.elements]
				.filter((element) => element.isConnected)
				.map((target) => (
				{
					target,
					contentRect: target.getBoundingClientRect(),
					borderBoxSize: [
						{
							blockSize: target.getBoundingClientRect().height,
							inlineSize: 800,
						},
					],
					contentBoxSize: [],
					devicePixelContentBoxSize: [],
				}));
			observer.callback(observations, observer);
		}
	});
}

function scrollTo(main: HTMLElement, top: number)
{
	act(() =>
	{
		main.scrollTop = top;
		fireEvent.scroll(main);
	});
}

async function settle(main: HTMLElement)
{
	for (let batch = 0; batch < 30; batch++)
	{
		const before = JSON.stringify(
			{
				top: main.scrollTop,
				rows: paintedRows(),
				height: contentHeight(),
			},
		);
		deliverMeasurements();
		await act(() => fireEvent.scroll(main));
		if (
			before ===
			JSON.stringify(
				{
					top: main.scrollTop,
					rows: paintedRows(),
					height: contentHeight(),
				},
			)
		)
			return;
	}
	throw new Error("Transcript geometry did not settle within 30 batches.");
}

function chat(windowLines: SessionLine[], sessionId = "example-virtual-anchoring")
{
	return (
		<main
			style={
			{
				overflowY: "auto",
			}}
			data-testid="main"
		>
			<SessionChat
				sessionId={sessionId}
				shouldScrollToEnd={false}
				lines={windowLines}
				toolResultMap={new Map()}
			/>
		</main>
	);
}

/** The painted rows, named by the message each draws rather than by its shifting window index. */
function paintedMessages(): Array<
{
	message: string;
	top: number;
}>
{
	return paintedBoxes().map(({row, top}) => (
	{
		message: /Fabricated (?:long prompt|message \d+)/.exec(row.textContent)![0],
		top,
	}));
}

async function mountChat(windowLines = lines, sessionId?: string): Promise<HTMLElement>
{
	render(chat(windowLines, sessionId));
	const main = screen.getByTestId("main");
	Object.defineProperty(
		main,
		"clientHeight",
		{
			configurable: true,
			value: VIEWPORT_HEIGHT,
		},
	);
	Object.defineProperty(
		main,
		"scrollHeight",
		{
			configurable: true,
			get: contentHeight,
		},
	);
	await settle(main);
	return main;
}

beforeEach(() =>
{
	scrollPosition = 0;
	vi.stubGlobal("ResizeObserver", ControlledResizeObserver);
	vi.stubGlobal("requestAnimationFrame", () => 0);
	vi.stubGlobal("cancelAnimationFrame", () => {});
	Object.defineProperty(
		Element.prototype,
		"scrollTop",
		{
			configurable: true,
			get()
			{
				return clampedPosition();
			},
			set(value: number)
			{
				scrollPosition = Math.min(Math.max(0, value), Math.max(0, contentHeight() - VIEWPORT_HEIGHT));
			},
		},
	);
	// TruncatedContent clamps a bubble whose content overflows its threshold.
	Object.defineProperty(
		HTMLElement.prototype,
		"scrollHeight",
		{
			configurable: true,
			get(this: HTMLElement)
			{
				return this.textContent.includes(LONG_PROMPT) ? LONG_PROMPT_FULL_HEIGHT : 0;
			},
		},
	);
	vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element)
	{
		if (this.localName === "main") return new DOMRect(0, 0, 800, VIEWPORT_HEIGHT);
		if (this.getAttribute("data-testid") === "virtualized-transcript")
		{
			const {height} = layout();
			return new DOMRect(0, -clampedPosition(height), 800, height);
		}
		if (this instanceof HTMLElement && this.hasAttribute("data-transcript-entry-index"))
		{
			const {top, height} = rowBox(this);
			return new DOMRect(0, top, 800, height);
		}
		// The Show more toggle ends its row.
		if (this.getAttribute("data-testid") === "user-message-show-more")
		{
			const {top, height} = rowBox(this.closest<HTMLElement>("[data-transcript-entry-index]")!);
			return new DOMRect(0, top + height - TOGGLE_HEIGHT, 80, TOGGLE_HEIGHT);
		}
		return new DOMRect();
	});
});

afterEach(() =>
{
	cleanup();
	Object.defineProperty(Element.prototype, "scrollTop", nativeScrollTop);
	delete (
		HTMLElement.prototype as
		{
			scrollHeight?: number;
		}
	).scrollHeight;
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	ControlledResizeObserver.active.clear();
});

it("keeps the painted rows in place when scrolling up mounts a row shorter than its estimate", async () =>
{
	const main = await mountChat();
	scrollTo(main, 3000);
	await settle(main);
	const [anchor] = paintedRows();

	// Mount the unmeasured row above the window; nothing has observed it yet.
	scrollTo(main, main.scrollTop - 400);

	const row = mountedRows().find((candidate) => candidate.dataset["transcriptEntryIndex"] === anchor!.entry)!;
	expect(
		{
			entry: anchor!.entry,
			top: rowBox(row).top,
		},
	).toStrictEqual(
		{
			entry: anchor!.entry,
			top: anchor!.top + 400,
		},
	);
});

it("covers the viewport in the scroll's own commit when the mounted rows are shorter than their estimates", async () =>
{
	const main = await mountChat();

	scrollTo(main, 1500);

	expect(
		{
			blank: blankPixels(),
			rows: paintedRows().length,
		},
	).toStrictEqual(
		{
			blank: 0,
			rows: 10,
		},
	);
});

it("commits the scrolled-to window inside the scroll event, before the browser paints it", async () =>
{
	const main = await mountChat();
	main.scrollTop = 3000;

	// Dispatched outside act: a render React merely schedules would land after this frame's paint.
	main.dispatchEvent(new Event("scroll"));

	expect(
		{
			blank: blankPixels(),
			rows: paintedRows().length,
		},
	).toStrictEqual(
		{
			blank: 0,
			rows: 11,
		},
	);
	await act(async () => {});
});

it("keeps the reader's rows in place when an earlier page of records lands above them", async () =>
{
	const {rerender} = render(chat(lines.slice(60)));
	const main = screen.getByTestId("main");
	Object.defineProperty(
		main,
		"clientHeight",
		{
			configurable: true,
			value: VIEWPORT_HEIGHT,
		},
	);
	Object.defineProperty(
		main,
		"scrollHeight",
		{
			configurable: true,
			get: contentHeight,
		},
	);
	await settle(main);
	scrollTo(main, 900);
	await settle(main);
	const before = paintedMessages();

	act(() =>
	{
		rerender(chat(lines));
	});
	const landed = paintedMessages();
	await settle(main);

	expect(
		{
			landed,
			measured: paintedMessages(),
		},
	).toStrictEqual(
		{
			landed: before,
			measured: before,
		},
	);
});

it("keeps the reader's rows in place across repeated earlier pages while scrolling up", async () =>
{
	const {rerender} = render(chat(lines.slice(80)));
	const main = screen.getByTestId("main");
	Object.defineProperty(
		main,
		"clientHeight",
		{
			configurable: true,
			value: VIEWPORT_HEIGHT,
		},
	);
	Object.defineProperty(
		main,
		"scrollHeight",
		{
			configurable: true,
			get: contentHeight,
		},
	);
	await settle(main);
	scrollTo(main, 400);
	await settle(main);
	const moves: Array<
	{
		message: string;
		moved: number;
	}> = [];
	for (const start of [60, 40, 20, 0])
	{
		const [anchor] = paintedMessages();
		scrollTo(main, main.scrollTop - 100);
		act(() =>
		{
			rerender(chat(lines.slice(start)));
		});
		await settle(main);
		const now = paintedMessages().find((row) => row.message === anchor!.message);
		moves.push(
			{
				message: anchor!.message,
				moved: now!.top - anchor!.top,
			},
		);
	}

	expect(moves.map(({moved}) => moved)).toStrictEqual([100, 100, 100, 100]);
});

/** The transcript with message `index` replaced by the long prompt. */
function withLongPromptAt(index: number): SessionLine[]
{
	return lines.with(
		index,
		{
			type: "user",
			uuid: `example-message-${index}`,
			lineIndex: index,
			message:
			{
				role: "user",
				content: LONG_PROMPT,
			},
		},
	);
}

it("remembers an expanded prompt while the window unmounts its row and after leaving the session, but not in a fork", async () =>
{
	const main = await mountChat(withLongPromptAt(0));
	fireEvent.click(screen.getByTestId("user-message-show-more"));
	await settle(main);
	scrollTo(main, 5000);
	await settle(main);
	const away = screen.queryByTestId("user-message-show-more");
	scrollTo(main, 0);
	await settle(main);
	const toggleText = () => screen.getByTestId("user-message-show-more").textContent;
	const back = toggleText();
	cleanup();
	// A fork copies its parent's message uuids.
	await mountChat(withLongPromptAt(0), "example-fork");
	const fork = toggleText();
	cleanup();
	await mountChat(withLongPromptAt(0));

	expect(
		{
			away,
			back,
			fork,
			reopened: toggleText(),
		},
	).toStrictEqual(
		{
			away: null,
			back: "Show less",
			fork: "Show more",
			reopened: "Show less",
		},
	);
});

// Each row holds a prompt and its answer, so the prompt's starts at 600 and, expanded, ends at 1866. Stopping past it first makes a row below it the held one.
it.each([
	{
		from: "above",
		stops: [1500],
	},
	{
		from: "below",
		stops: [2000, 1500],
	},
])("keeps the toggle where it is on collapse, reached from $from", async ({stops}) =>
{
	const main = await mountChat(withLongPromptAt(20));
	scrollTo(main, 500);
	await settle(main);
	fireEvent.click(screen.getByTestId("user-message-show-more"));
	await settle(main);
	for (const stop of stops)
	{
		scrollTo(main, stop);
		await settle(main);
	}
	const place = () => (
	{
		scrollTop: main.scrollTop,
		toggleTop: screen.getByTestId("user-message-show-more").getBoundingClientRect().top,
	});
	const before = place();
	fireEvent.click(screen.getByTestId("user-message-show-more"));
	const collapsed = place();
	await settle(main);

	const held =
	{
		scrollTop: 1500 - (LONG_PROMPT_FULL_HEIGHT - LONG_PROMPT_CLAMPED_HEIGHT),
		toggleTop: before.toggleTop,
	};
	expect(
		{
			before,
			collapsed,
			settled: place(),
		},
	).toStrictEqual(
		{
			before:
			{
				scrollTop: 1500,
				toggleTop: 1866 - TOGGLE_HEIGHT - 1500,
			},
			collapsed: held,
			settled: held,
		},
	);
});

it("leaves a transcript at its end there on collapse", async () =>
{
	const main = await mountChat(withLongPromptAt(118));
	const end = () => contentHeight() - VIEWPORT_HEIGHT;
	for (const label of ["Show more", "Show less"])
	{
		// Rows measured on the way down move the end.
		for (let pass = 0; pass < 3; pass++)
		{
			scrollTo(main, end());
			await settle(main);
		}
		const button = screen.getByTestId("user-message-show-more");
		expect(button.textContent).toBe(label);
		fireEvent.click(button);
	}
	const collapsed = main.scrollTop - end();
	await settle(main);

	expect(
		{
			collapsed,
			settled: main.scrollTop - end(),
		},
	).toStrictEqual(
		{
			collapsed: 0,
			settled: 0,
		},
	);
});

it("lets the reader scroll up past a long prompt whose clamp lands after it mounts", async () =>
{
	const withLongPrompt = lines.map((line, index) =>
		index === 0
			?
				{
					...line,
					message:
					{
						role: "user",
						content: `${LONG_PROMPT}\n${"plan step\n".repeat(80)}`,
					},
				}
			: line,
	);
	const main = await mountChat(withLongPrompt);
	scrollTo(main, 1500);
	await settle(main);

	// Wheel up 400px at a time, one frame each, as the reader would.
	const pushedBack: Array<
	{
		asked: number;
		landed: number;
	}> = [];
	for (let wheel = 0; wheel < 12 && main.scrollTop > 0 && pushedBack.length === 0; wheel++)
	{
		const asked = Math.max(0, main.scrollTop - 400);
		scrollTo(main, asked);
		await settle(main);
		if (main.scrollTop > asked + 400)
			pushedBack.push(
				{
					asked,
					landed: main.scrollTop,
				},
			);
	}

	expect(
		{
			pushedBack,
			top: main.scrollTop,
			first: paintedMessages()[0]?.message,
		},
	).toStrictEqual(
		{
			pushedBack: [],
			top: 0,
			first: LONG_PROMPT,
		},
	);
});
