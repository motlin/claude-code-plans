// @vitest-environment jsdom

import {afterEach, expect, it, vi} from "vite-plus/test";
import {decisionRowObscured} from "../src/lib/dock-keys";

afterEach(() =>
{
	document.body.replaceChildren();
	Reflect.deleteProperty(document, "elementFromPoint");
	vi.restoreAllMocks();
});

it("calls a decision row obscured when it is hidden, clipped by the viewport or covered at its centre", () =>
{
	const row = document.createElement("div");
	const button = document.createElement("button");
	const cover = document.createElement("div");
	row.append(button);
	document.body.append(row, cover);
	const {innerWidth, innerHeight} = window;
	const inView = new DOMRect(10, 20, 200, 40);
	const probe = (rect: DOMRect, hit: Element | null, visible = true) =>
	{
		vi.spyOn(row, "getBoundingClientRect").mockReturnValue(rect);
		const elementFromPoint = vi.fn<(x: number, y: number) => Element | null>(() => hit);
		Object.assign(
			document,
			{
				elementFromPoint,
			},
		);
		Object.assign(
			row,
			{
				checkVisibility: () => visible,
			},
		);
		return {
			obscured: decisionRowObscured(row),
			points: elementFromPoint.mock.calls,
		};
	};
	const centre = [[110, 40]];
	expect(
		{
			onRow: probe(inView, row),
			onButton: probe(inView, button),
			covered: probe(inView, cover),
			hidden: probe(inView, row, false),
			above: probe(new DOMRect(10, -1, 200, 40), row),
			below: probe(new DOMRect(10, innerHeight - 39, 200, 40), row),
			left: probe(new DOMRect(-1, 20, 200, 40), row),
			right: probe(new DOMRect(innerWidth - 199, 20, 200, 40), row),
			withinTolerance: probe(new DOMRect(10, -0.5, 200, 40), row),
		},
	).toStrictEqual(
		{
			onRow:
			{
				obscured: false,
				points: centre,
			},
			onButton:
			{
				obscured: false,
				points: centre,
			},
			covered:
			{
				obscured: true,
				points: centre,
			},
			hidden:
			{
				obscured: true,
				points: [],
			},
			above:
			{
				obscured: true,
				points: [],
			},
			below:
			{
				obscured: true,
				points: [],
			},
			left:
			{
				obscured: true,
				points: [],
			},
			right:
			{
				obscured: true,
				points: [],
			},
			withinTolerance:
			{
				obscured: false,
				points: [[110, 19.5]],
			},
		},
	);
});
