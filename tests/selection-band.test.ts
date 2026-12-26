// @vitest-environment jsdom

import {afterEach, beforeEach, describe, expect, it, vi} from "vite-plus/test";

import {type BandRect, bandRects, mergeBandRects} from "../src/lib/selection-band";

function rect(left: number, top: number, width: number, height: number): BandRect
{
	return {
		left,
		top,
		width,
		height,
	};
}

function rounded(rects: BandRect[]): BandRect[]
{
	const round = (value: number): number => Number(value.toFixed(2));
	return rects.map(({left, top, width, height}) => rect(round(left), round(top), round(width), round(height)));
}

describe("mergeBandRects", () =>
{
	it.each([
		{
			name: "one strip per line across inline code",
			rects: [
				rect(52, 1984.5, 91, 18),
				rect(143, 1984.5, 186.7, 18),
				rect(334.7, 1986.5, 121.9, 15.5),
				rect(461.6, 1984.5, 73.2, 18),
				rect(534.8, 1984.5, 4.2, 18),
				rect(52, 2005.5, 404.9, 18),
			],
			strips: [rect(52, 1984.5, 487, 18), rect(52, 2005.5, 404.9, 18)],
		},
		{
			name: "a gap of half the line height, whatever order the rects come in",
			rects: [rect(60, 100, 50, 20), rect(0, 100, 50, 20)],
			strips: [rect(0, 100, 110, 20)],
		},
		{
			name: "two strips past half the line height, each as tall as the line",
			rects: [rect(0, 100, 50, 20), rect(61, 104, 50, 12)],
			strips: [rect(0, 100, 50, 20), rect(61, 100, 50, 20)],
		},
		{
			name: "a taller rect joins a line whose middle it covers",
			rects: [rect(0, 100, 50, 10), rect(50, 102, 50, 40)],
			strips: [rect(0, 100, 100, 42)],
		},
		{
			name: "rects with no width or height dropped",
			rects: [rect(0, 100, 0, 20), rect(0, 100, 50, 0), rect(80, 100, 50, 20)],
			strips: [rect(80, 100, 50, 20)],
		},
		{
			name: "nothing for nothing",
			rects: [],
			strips: [],
		},
	])("gives $name", ({rects, strips}) =>
	{
		expect(rounded(mergeBandRects(rects))).toStrictEqual(strips);
	});
});

describe("bandRects", () =>
{
	const originalClientRects = Object.getOwnPropertyDescriptor(Range.prototype, "getClientRects")!;
	let host: HTMLElement;

	/** Lays text out as 10px per character, 20px high, each text node on its own line. */
	beforeEach(() =>
	{
		host = document.createElement("div");
		document.body.append(host);
		Object.defineProperty(
			Range.prototype,
			"getClientRects",
			{
				configurable: true,
				value(this: Range)
				{
					const text = this.startContainer;
					if (text !== this.endContainer || text.parentElement?.closest("[data-no-rects]")) return [];
					const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
					let line = 0;
					while (walker.nextNode() !== text) line += 1;
					return [rect(this.startOffset * 10, line * 20, (this.endOffset - this.startOffset) * 10, 20)];
				},
			},
		);
	});

	afterEach(() =>
	{
		vi.restoreAllMocks();
		Object.defineProperty(Range.prototype, "getClientRects", originalClientRects);
		document.body.replaceChildren();
	});

	function rangeOver(html: string): Range
	{
		host.innerHTML = html;
		const range = document.createRange();
		range.selectNodeContents(host);
		return range;
	}

	it("cuts the first and last text nodes to the range's offsets", () =>
	{
		const range = rangeOver("<p>alpha</p><p><b>bravo</b></p><p>charlie</p><p>delta</p>");
		const [first, , third] = host.querySelectorAll("p");
		range.setStart(first!.firstChild!, 2);
		range.setEnd(third!.firstChild!, 4);

		expect(bandRects(range, host)).toStrictEqual([rect(20, 0, 30, 20), rect(0, 20, 50, 20), rect(0, 40, 40, 20)]);
	});

	it("takes a range inside one text node, and one that ends between elements", () =>
	{
		const range = rangeOver("<p>alpha</p><p>bravo</p><p>charlie</p>");
		const text = host.querySelector("p")!.firstChild!;
		range.setStart(text, 1);
		range.setEnd(text, 3);
		expect(bandRects(range, host)).toStrictEqual([rect(10, 0, 20, 20)]);

		range.setStart(host, 1);
		range.setEnd(host, 2);
		expect(bandRects(range, host)).toStrictEqual([rect(0, 20, 50, 20)]);

		range.collapse();
		expect(bandRects(range, host)).toStrictEqual([]);
	});

	it("crops text to the box of an ancestor that clips it", () =>
	{
		const range = rangeOver('<div style="overflow: hidden"><p>alpha</p></div>');
		vi.spyOn(host.querySelector("div")!, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 5, 25, 100));

		expect(bandRects(range, host)).toStrictEqual([rect(10, 5, 25, 15)]);
	});

	it.each([
		"background-color: rgb(255, 255, 255)",
		"background-image: linear-gradient(red, blue)",
		"opacity: 0.5",
		"visibility: hidden",
	])("gives up on text in front of a solid ancestor: %s", (style) =>
	{
		expect(bandRects(rangeOver(`<p>alpha</p><div style="${style}"><p>bravo</p></div>`), host)).toBeNull();
	});

	it("keeps going past see-through ancestors, text that is not laid out, and the host's own background", () =>
	{
		host.style.backgroundColor = "rgb(255, 255, 255)";
		const range = rangeOver(
			[
				'<div style="background-color: rgba(0, 0, 0, 0.05)">alpha</div>',
				'<div style="background-color: rgb(255, 255, 255)" data-no-rects>bravo</div>',
				'<div style="background-color: rgb(255, 255, 255)" class="sr-only"><b>charlie</b></div>',
				"<div>delta</div>",
			].join(""),
		);

		expect(bandRects(range, host)).toStrictEqual([rect(0, 0, 50, 20), rect(0, 60, 50, 20)]);
	});

	it("looks each ancestor's style up once", () =>
	{
		const range = rangeOver("<p>alpha<b>bravo</b>charlie</p>");
		const getComputedStyle = vi.spyOn(window, "getComputedStyle");

		bandRects(range, host);

		expect(getComputedStyle.mock.calls).toStrictEqual([[host.querySelector("p")], [host.querySelector("b")]]);
	});
});
