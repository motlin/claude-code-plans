// @vitest-environment jsdom

import {act, cleanup, render} from "@testing-library/react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";

import {usePromptJump, type PromptJumpVirtualizer} from "../src/hooks/use-prompt-jump";

const MAC_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36";
const LINUX_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36";

const ENTRY_HEIGHT = 100;

interface MockVirtualizer extends PromptJumpVirtualizer
{
	scrollToEntry: ReturnType<typeof vi.fn<(index: number) => void>>;
}

/** Ten 100px entries; prompts sit at entries 1, 4 and 7. */
function mockVirtualizer(viewportOffset: number, atBottom = false): MockVirtualizer
{
	return {
		promptIndices: [1, 4, 7],
		entryOffset: (index) => index * ENTRY_HEIGHT,
		viewportOffset: () => viewportOffset,
		atBottom: () => atBottom,
		scrollToEntry: vi.fn<(index: number) => void>(),
	};
}

function Harness({virtualizer}: {virtualizer: PromptJumpVirtualizer})
{
	usePromptJump(virtualizer);
	return null;
}

function press(key: "ArrowUp" | "ArrowDown", mac: boolean): KeyboardEvent
{
	const event = new KeyboardEvent(
		"keydown",
		{
			key,
			code: key,
			metaKey: mac,
			altKey: true,
			bubbles: true,
			cancelable: true,
		},
	);
	act(() =>
	{
		document.body.dispatchEvent(event);
	});
	return event;
}

function jumps(viewportOffset: number, key: "ArrowUp" | "ArrowDown", mac = true)
{
	vi.spyOn(navigator, "userAgent", "get").mockReturnValue(mac ? MAC_UA : LINUX_UA);
	const virtualizer = mockVirtualizer(viewportOffset);
	render(<Harness virtualizer={virtualizer} />);
	const event = press(key, mac);
	return {
		scrolledTo: virtualizer.scrollToEntry.mock.calls,
		prevented: event.defaultPrevented,
	};
}

describe("prompt jump", () =>
{
	afterEach(() =>
	{
		cleanup();
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it("⌥⌘↑ jumps to the prompt above the viewport top", () =>
	{
		expect(jumps(550, "ArrowUp")).toStrictEqual(
			{
				scrolledTo: [[4]],
				prevented: true,
			},
		);
	});

	it("⌥⌘↓ jumps to the prompt below the viewport top", () =>
	{
		expect(jumps(550, "ArrowDown")).toStrictEqual(
			{
				scrolledTo: [[7]],
				prevented: true,
			},
		);
	});

	it("skips the current prompt both ways, from 12px above the viewport top to 12px past the 20px landing", () =>
	{
		const targets = [413, 412, 400, 385, 368, 367].map((viewportOffset) =>
		{
			const previous = jumps(viewportOffset, "ArrowUp").scrolledTo;
			cleanup();
			const next = jumps(viewportOffset, "ArrowDown").scrolledTo;
			cleanup();
			return {
				viewportOffset,
				previous,
				next,
			};
		});
		const skipped =
		{
			previous: [[1]],
			next: [[7]],
		};
		expect(targets).toStrictEqual([
			{
				viewportOffset: 413,
				previous: [[4]],
				next: [[7]],
			},
			{
				viewportOffset: 412,
				...skipped,
			},
			{
				viewportOffset: 400,
				...skipped,
			},
			{
				viewportOffset: 385,
				...skipped,
			},
			{
				viewportOffset: 368,
				...skipped,
			},
			{
				viewportOffset: 367,
				previous: [[1]],
				next: [[4]],
			},
		]);
	});

	it("⌥⌘↓ does nothing at the bottom, where ⌥⌘↑ still jumps", () =>
	{
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue(MAC_UA);
		const virtualizer = mockVirtualizer(550, true);
		render(<Harness virtualizer={virtualizer} />);
		press("ArrowDown", true);
		press("ArrowUp", true);
		expect(virtualizer.scrollToEntry.mock.calls).toStrictEqual([[4]]);
	});

	it("chains quick presses from the last landed prompt, until 1500ms pass or the reader acts", () =>
	{
		vi.useFakeTimers();
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue(MAC_UA);
		const key = (init: KeyboardEventInit) => () => new KeyboardEvent("keydown", init);
		/** Jumps up from a viewport that never moves (to 7), acts, then jumps again: 4 chains, 7 starts over. */
		const secondJump = (between: () => void) =>
		{
			const virtualizer = mockVirtualizer(850);
			render(<Harness virtualizer={virtualizer} />);
			press("ArrowUp", true);
			between();
			press("ArrowUp", true);
			cleanup();
			return virtualizer.scrollToEntry.mock.calls.slice(1);
		};
		const after = (event: () => Event) =>
			secondJump(() =>
			{
				document.body.dispatchEvent(event());
			});
		const wait = (milliseconds: number) =>
			secondJump(() =>
			{
				vi.advanceTimersByTime(milliseconds);
			});
		const chainedNext = () =>
		{
			const virtualizer = mockVirtualizer(850, true);
			render(<Harness virtualizer={virtualizer} />);
			press("ArrowUp", true);
			press("ArrowUp", true);
			press("ArrowDown", true);
			press("ArrowDown", true);
			cleanup();
			return virtualizer.scrollToEntry.mock.calls;
		};
		expect(
			{
				chainedNext: chainedNext(),
				at1500: wait(1500),
				at1501: wait(1501),
				modifier: after(
					key(
						{
							key: "Meta",
						},
					),
				),
				heldJump: after(
					key(
						{
							key: "ArrowUp",
							code: "ArrowUp",
							metaKey: true,
							altKey: true,
							repeat: true,
						},
					),
				),
				plainKey: after(
					key(
						{
							key: "a",
							code: "KeyA",
						},
					),
				),
				wheel: after(() => new Event("wheel")),
				touchmove: after(() => new Event("touchmove")),
				pointerdown: after(() => new Event("pointerdown")),
			},
		).toStrictEqual(
			{
				chainedNext: [[7], [4], [7]],
				at1500: [[4]],
				at1501: [[7]],
				modifier: [[4]],
				heldJump: [[4]],
				plainKey: [[7]],
				wheel: [[7]],
				touchmove: [[7]],
				pointerdown: [[7]],
			},
		);
	});

	it("is a no-op above the first prompt", () =>
	{
		expect(jumps(100, "ArrowUp")).toStrictEqual(
			{
				scrolledTo: [],
				prevented: false,
			},
		);
	});

	it("is a no-op below the last prompt", () =>
	{
		expect(jumps(700, "ArrowDown")).toStrictEqual(
			{
				scrolledTo: [],
				prevented: false,
			},
		);
	});

	it("uses Alt+↑ / Alt+↓ off mac", () =>
	{
		expect(jumps(550, "ArrowUp", false)).toStrictEqual(
			{
				scrolledTo: [[4]],
				prevented: true,
			},
		);
	});

	it("does nothing without prompts", () =>
	{
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue(MAC_UA);
		const virtualizer =
		{
			...mockVirtualizer(0),
			promptIndices: [],
		};
		render(<Harness virtualizer={virtualizer} />);
		press("ArrowDown", true);
		expect(virtualizer.scrollToEntry.mock.calls).toStrictEqual([]);
	});
});
