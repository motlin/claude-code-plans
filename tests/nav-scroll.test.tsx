// @vitest-environment jsdom

import {act, cleanup, render} from "@testing-library/react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";
import {NavScroll} from "../src/components/sidebar/nav-scroll";

afterEach(() =>
{
	cleanup();
	vi.restoreAllMocks();
});

const ROW_HEIGHT = 32;
const VIEW =
{
	top: 125,
	bottom: 730,
};

/** Lay rows out on a 32px pitch inside a 605px scroller at y=125, as the real sidebar does. */
function layOut(scroller: HTMLElement): void
{
	vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement)
	{
		if (this === scroller)
			return DOMRect.fromRect(
				{
					x: 4,
					y: VIEW.top,
					width: 284,
					height: VIEW.bottom - VIEW.top,
				},
			);
		const index = Number(this.dataset["index"] ?? 0);
		return DOMRect.fromRect(
			{
				x: 8,
				y: VIEW.top + index * ROW_HEIGHT - scroller.scrollTop,
				width: 269,
				height: ROW_HEIGHT,
			},
		);
	});
}

/** `count` rows with the open one at `active`; rows in `multi` are multi-selected, drawn like the open row. */
function rows(count: number, active: number | null, multi: readonly number[] = [])
{
	return Array.from(
		{
			length: count,
		},
		(_, index) => (
			<a
				key={index}
				data-index={index}
				data-row-main-button=""
				data-selected={index === active || multi.includes(index) ? "focused" : undefined}
				aria-current={index === active ? "page" : undefined}
				href={`#${index}`}
			>
				Session {index}
			</a>
		),
	);
}

describe("NavScroll", () =>
{
	it("scrolls the active session row up into view, bottom-aligned, once its row renders", async () =>
	{
		const {getByTestId, rerender} = render(<NavScroll activeKey="session-35">{rows(0, null)}</NavScroll>);
		const scroller = getByTestId("nav-scroll");
		layOut(scroller);
		await act(async () =>
		{
			rerender(<NavScroll activeKey="session-35">{rows(40, 35)}</NavScroll>);
			await Promise.resolve();
		});

		// Row 35 spans 1245-1277 unscrolled; the 605px view ends at 730.
		expect(scroller.scrollTop).toBe(35 * ROW_HEIGHT + ROW_HEIGHT - (VIEW.bottom - VIEW.top));
	});

	it("reveals the open row, not a multi-selected row drawn like it above, by its aria-current", async () =>
	{
		const {getByTestId, rerender} = render(<NavScroll activeKey="session-35">{rows(0, null)}</NavScroll>);
		const scroller = getByTestId("nav-scroll");
		layOut(scroller);
		await act(async () =>
		{
			rerender(<NavScroll activeKey="session-35">{rows(40, 35, [2, 30])}</NavScroll>);
			await Promise.resolve();
		});

		expect(scroller.scrollTop).toBe(35 * ROW_HEIGHT + ROW_HEIGHT - (VIEW.bottom - VIEW.top));
	});

	it("leaves the scroll alone when the active row is already visible", async () =>
	{
		const {getByTestId, rerender} = render(<NavScroll activeKey="session-3">{rows(0, null)}</NavScroll>);
		const scroller = getByTestId("nav-scroll");
		layOut(scroller);
		await act(async () =>
		{
			rerender(<NavScroll activeKey="session-3">{rows(40, 3)}</NavScroll>);
			await Promise.resolve();
		});

		expect(scroller.scrollTop).toBe(0);
	});
});

describe("NavScroll inset", () =>
{
	it("insets its rows 4px from the left and from the right only by what the scrollbar lane leaves of 8px, as upstream does", () =>
	{
		const {getByTestId} = render(<NavScroll activeKey={null}>{rows(1, null)}</NavScroll>);
		const classes = getByTestId("nav-scroll").className.split(" ");
		expect(classes.filter((name) => /^(-?m[lr]|p[lre])-/.test(name))).toStrictEqual([
			"-ml-1",
			"-mr-2",
			"pl-1",
			"pe-[max(0px,calc(8px-var(--df-nav-scrollbar-lane,0px)))]",
		]);
	});
});
