// @vitest-environment jsdom

import {afterEach, expect, it, vi} from "vite-plus/test";
import {decisionRowObscured} from "../src/lib/dock-keys";

afterEach(() =>
{
	document.body.replaceChildren();
	Reflect.deleteProperty(document, "elementFromPoint");
	vi.restoreAllMocks();
});

it("calls a decision row obscured when it is hidden, clipped by the viewport or a scroller, or covered at any corner", () =>
{
	const scroller = document.createElement("div");
	const row = document.createElement("div");
	const button = document.createElement("button");
	const cover = document.createElement("div");
	row.append(button);
	scroller.append(row);
	document.body.append(scroller, cover);
	const {innerWidth, innerHeight} = window;
	const inView = new DOMRect(10, 20, 200, 40);
	const probe = ({
		rect = inView,
		hit = () => row,
		visible = true,
		scrollerRect = new DOMRect(0, 0, innerWidth, innerHeight),
		overflow = "auto",
	}: {
		rect?: DOMRect;
		hit?: (x: number, y: number) => Element | null;
		visible?: boolean;
		scrollerRect?: DOMRect;
		overflow?: "auto" | "visible";
	}) =>
	{
		scroller.style.overflow = overflow;
		vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(scrollerRect);
		vi.spyOn(row, "getBoundingClientRect").mockReturnValue(rect);
		Object.assign(
			document,
			{
				elementFromPoint: hit,
			},
		);
		Object.assign(
			row,
			{
				checkVisibility: () => visible,
			},
		);
		return decisionRowObscured(row);
	};
	const coveredAt = (coveredX: number, coveredY: number) => (x: number, y: number) =>
		x === coveredX && y === coveredY ? cover : row;
	const cutOff = new DOMRect(0, 0, innerWidth, 59);
	expect(
		{
			onRow: probe({}),
			onButton: probe(
				{
					hit: () => button,
				},
			),
			coveredTopLeft: probe(
				{
					hit: coveredAt(11, 21),
				},
			),
			coveredTopRight: probe(
				{
					hit: coveredAt(209, 21),
				},
			),
			coveredBottomLeft: probe(
				{
					hit: coveredAt(11, 59),
				},
			),
			coveredBottomRight: probe(
				{
					hit: coveredAt(209, 59),
				},
			),
			coveredAtCentreOnly: probe(
				{
					hit: coveredAt(110, 40),
				},
			),
			hidden: probe(
				{
					visible: false,
				},
			),
			above: probe(
				{
					rect: new DOMRect(10, -1, 200, 40),
				},
			),
			below: probe(
				{
					rect: new DOMRect(10, innerHeight - 39, 200, 40),
				},
			),
			left: probe(
				{
					rect: new DOMRect(-1, 20, 200, 40),
				},
			),
			right: probe(
				{
					rect: new DOMRect(innerWidth - 199, 20, 200, 40),
				},
			),
			withinTolerance: probe(
				{
					rect: new DOMRect(10, -0.5, 200, 40),
				},
			),
			cutOffByScroller: probe(
				{
					scrollerRect: cutOff,
				},
			),
			cutOffSidewaysByScroller: probe(
				{
					scrollerRect: new DOMRect(11, 0, innerWidth, innerHeight),
				},
			),
			pastUnclippedParent: probe(
				{
					scrollerRect: cutOff,
					overflow: "visible",
				},
			),
		},
	).toStrictEqual(
		{
			onRow: false,
			onButton: false,
			coveredTopLeft: true,
			coveredTopRight: true,
			coveredBottomLeft: true,
			coveredBottomRight: true,
			coveredAtCentreOnly: false,
			hidden: true,
			above: true,
			below: true,
			left: true,
			right: true,
			withinTolerance: false,
			cutOffByScroller: true,
			cutOffSidewaysByScroller: true,
			pastUnclippedParent: false,
		},
	);
});
