// @vitest-environment jsdom

import {cleanup, render, screen} from "@testing-library/react";
import {afterEach, describe, expect, it} from "vite-plus/test";
import {SESSION_TILE_CLASS} from "../src/components/dock-tokens";
import {SessionSkeleton} from "../src/components/session-skeleton";

afterEach(cleanup);

const HEADER_ROW_CLASS =
	"flex items-center sm:mx-2 pt-[var(--cds-toolbar-pad-block,0.25rem)] mb-[calc(1.5rem-var(--cds-h-control)-var(--cds-toolbar-pad-block,0.25rem))] ps-[var(--tile-title-start,0px)] [--session-header-end:1rem] sm:[--session-header-end:0.75rem] pe-[var(--session-header-end)]";
const HEADER_SLOT_CLASS = "flex size-[var(--cds-h-control)] shrink-0 items-center justify-center me-1.5";

describe("SessionSkeleton", () =>
{
	it("fills the loaded session's tiles viewport and chat slot, so the route shell drops its inset while the session loads too", () =>
	{
		const {container} = render(<SessionSkeleton footer={<p>Fabricated composer</p>} />);
		const viewport = container.firstElementChild!;
		const slot = viewport.firstElementChild!;
		const tile = slot.firstElementChild!;

		expect(
			{
				viewport: [viewport.hasAttribute("data-tiles-viewport"), viewport.className],
				slot: [slot.getAttribute("data-tile-slot"), slot.className],
				tile: [tile.hasAttribute("data-session-tile"), tile.className],
				skeletonBox: screen.getByTestId("session-skeleton").parentElement === tile.firstElementChild,
				footer: tile.lastElementChild?.textContent,
			},
		).toStrictEqual(
			{
				viewport: [true, "h-full"],
				slot: ["chat", "@container/tile-slot h-full sm:bg-page sm:pb-2"],
				tile: [true, `${SESSION_TILE_CLASS} relative`],
				skeletonBox: true,
				footer: "Fabricated composer",
			},
		);
	});

	it("draws upstream's pending session where the session will paint: the header dot and bar in the header slot, then a user bubble and three paragraph groups in the gutter-inset chat column, with no cards", () =>
	{
		const {container} = render(<SessionSkeleton />);
		const column = container.querySelector(".chat-column")!;

		expect(
			{
				bordered: container.querySelectorAll("[class*='border']").length,
				headerRow: container.querySelector("[data-skeleton-header]")!.className,
				header: Array.from(container.querySelector("[data-skeleton-header]")!.children, (bar) => bar.className),
				scroller: column.parentElement!.className,
				columnClassName: column.className,
				bubble: Array.from(column.querySelectorAll("[data-skeleton-bubble]"), (bubble) => bubble.className),
				groups: Array.from(column.querySelectorAll("[data-skeleton-paragraph]"), (group) =>
					Array.from(group.children, (bar) => bar.className.split(" ").find((name) => name.startsWith("w-"))),
				),
			},
		).toStrictEqual(
			{
				bordered: 0,
				headerRow: HEADER_ROW_CLASS,
				header: [HEADER_SLOT_CLASS, "h-[18px] w-[190px] motion-safe:animate-pulse rounded bg-fill-ghost-hover"],
				scroller: "overflow-y-auto [scrollbar-gutter:stable_both-edges]",
				columnClassName: "chat-column chat-list-column mt-[65px] flex flex-col",
				bubble: ["h-8 w-[288px] max-w-full self-end rounded-r7 motion-safe:animate-pulse bg-fill-ghost-hover"],
				groups: [
					["w-[95%]", "w-[99%]", "w-[91%]", "w-[57%]"],
					["w-[99%]", "w-[93%]", "w-[41%]"],
					["w-[96%]", "w-[89%]", "w-[65%]"],
				],
			},
		);
	});

	it("shows the session's known title with the device glyph where the loaded titlebar draws both, instead of the placeholder bar", () =>
	{
		const {container} = render(<SessionSkeleton title="ImmutableTreeMap entrySet contains upstream PR" />);
		const header = container.querySelector("[data-skeleton-header]")!;
		const slot = header.firstElementChild;
		const icon = slot?.querySelector("svg");
		const title = header.querySelector("[data-skeleton-title]");

		expect(
			{
				headerRow: header.className,
				slot:
				{
					tag: slot?.tagName,
					className: slot?.className,
				},
				icon:
				{
					className: icon?.getAttribute("class"),
					fontSize: icon?.style.fontSize,
				},
				title:
				{
					text: title?.textContent,
					className: title?.className,
				},
				bars: header.querySelectorAll(".motion-safe\\:animate-pulse").length,
			},
		).toStrictEqual(
			{
				headerRow: HEADER_ROW_CLASS,
				slot:
				{
					tag: "SPAN",
					className: HEADER_SLOT_CLASS,
				},
				icon:
				{
					className: "lucide lucide-laptop text-primary",
					fontSize: "calc(1.25rem * var(--cds-rem-scale, 1))",
				},
				title:
				{
					text: "ImmutableTreeMap entrySet contains upstream PR",
					className: "truncate text-body font-control-regular text-primary select-none min-w-0",
				},
				bars: 0,
			},
		);
	});

	it("announces Loading once and hides the whole frame from assistive tech with a role-less ghost header, as upstream's loading frame Lp", () =>
	{
		const title = "ImmutableTreeMap entrySet contains upstream PR";
		const {container} = render(<SessionSkeleton title={title} />);
		const frame = screen.getByTestId("session-skeleton");
		const root = container.querySelector("[data-route-skeleton]");

		expect(
			{
				root:
				{
					outermost: root === container.firstElementChild,
					pageLoading: root?.getAttribute("data-page-loading"),
					routeSkeleton: root?.getAttribute("data-route-skeleton"),
					variant: root?.getAttribute("data-variant"),
				},
				statuses: screen.queryAllByRole("status").map((status) => (
				{
					text: status.textContent,
					className: status.className,
					beforeFrame: status.nextElementSibling === frame,
				})),
				hidden: frame.getAttribute("aria-hidden"),
				toolbar: screen.queryByRole(
					"toolbar",
					{
						hidden: true,
					},
				),
				titleHidden: screen.getByText(title).closest('[aria-hidden="true"]') !== null,
			},
		).toStrictEqual(
			{
				root:
				{
					outermost: true,
					pageLoading: "",
					routeSkeleton: "",
					variant: "session",
				},
				statuses: [
					{
						text: "Loading",
						className: "sr-only",
						beforeFrame: true,
					},
				],
				hidden: "true",
				toolbar: null,
				titleHidden: true,
			},
		);
	});
});
