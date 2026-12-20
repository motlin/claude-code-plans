// @vitest-environment jsdom

import {afterEach, describe, expect, it} from "vite-plus/test";
import {bubbleBalanceWanted} from "../src/lib/bubble-balance";

const LINE = 20;

afterEach(() =>
{
	document.body.innerHTML = "";
});

function setHeights(el: Element, scrollHeight: number, clientHeight = scrollHeight): void
{
	Object.defineProperty(
		el,
		"scrollHeight",
		{
			configurable: true,
			value: scrollHeight,
		},
	);
	Object.defineProperty(
		el,
		"clientHeight",
		{
			configurable: true,
			value: clientHeight,
		},
	);
}

/** A bubble whose first child (the text) measures `lines` lines of `chars` characters. */
function bubble(lines: number, chars = 40, wrapper?: string): HTMLElement
{
	const el = document.createElement("div");
	el.style.lineHeight = `${LINE}px`;
	const text = document.createElement("p");
	text.textContent = "x".repeat(chars);
	setHeights(text, lines * LINE);
	el.append(text);
	if (wrapper === undefined) document.body.append(el);
	else
	{
		const outer = document.createElement("div");
		outer.className = wrapper;
		outer.append(el);
		document.body.append(outer);
	}
	return el;
}

describe("bubbleBalanceWanted (upstream Il)", () =>
{
	it("balances short bubbles of up to three lines and keeps pretty otherwise", () =>
	{
		const scrolling = bubble(3);
		const pre = document.createElement("pre");
		setHeights(pre, 4 * LINE, 3 * LINE);
		scrolling.append(pre);
		const unclipped = bubble(3);
		const tall = document.createElement("div");
		setHeights(tall, 4 * LINE);
		unclipped.append(tall);
		const noLineHeight = bubble(2);
		noLineHeight.style.lineHeight = "normal";
		expect(
			{
				oneShort: bubbleBalanceWanted(bubble(1, 200)),
				oneLong: bubbleBalanceWanted(bubble(1, 300)),
				two: bubbleBalanceWanted(bubble(2)),
				three: bubbleBalanceWanted(bubble(3)),
				four: bubbleBalanceWanted(bubble(4)),
				scrollingDescendant: bubbleBalanceWanted(scrolling),
				tallUnscrolledDescendant: bubbleBalanceWanted(unclipped),
				insideTextWrap: bubbleBalanceWanted(bubble(2, 40, "text-wrap")),
				noLineHeight: bubbleBalanceWanted(noLineHeight),
				empty: bubbleBalanceWanted(document.createElement("div")),
			},
		).toStrictEqual(
			{
				oneShort: true,
				oneLong: false,
				two: true,
				three: true,
				four: false,
				scrollingDescendant: false,
				tallUnscrolledDescendant: true,
				insideTextWrap: false,
				noLineHeight: false,
				empty: false,
			},
		);
	});
});
