// @vitest-environment jsdom

import {cleanup, render, screen} from "@testing-library/react";
import {afterEach, describe, expect, it} from "vite-plus/test";
import {SessionSkeleton} from "../src/components/session-skeleton";

afterEach(cleanup);

describe("SessionSkeleton", () =>
{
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
				headerRow: "flex items-center gap-[7px] px-[7px] pt-[6px]",
				header: [
					"size-[18px] shrink-0 rounded-full animate-pulse bg-fill-ghost-hover",
					"h-[18px] w-[190px] animate-pulse rounded bg-fill-ghost-hover",
				],
				scroller: "overflow-y-auto [scrollbar-gutter:stable_both-edges]",
				columnClassName: "chat-column chat-list-column mt-[56px] flex flex-col",
				bubble: ["h-8 w-[288px] max-w-full self-end rounded-r7 animate-pulse bg-fill-ghost-hover"],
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
				bars: header.querySelectorAll(".animate-pulse").length,
			},
		).toStrictEqual(
			{
				headerRow:
					"flex items-center pt-[var(--cds-toolbar-pad-block,0.25rem)] mb-[calc(1.5rem-var(--cds-h-control)-var(--cds-toolbar-pad-block,0.25rem))] ps-[var(--tile-title-start,0px)] [--session-header-end:1rem] sm:[--session-header-end:0.75rem] pe-[var(--session-header-end)]",
				slot:
				{
					tag: "SPAN",
					className: "flex size-[var(--cds-h-control)] shrink-0 items-center justify-center me-1.5",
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

	it("hides the whole frame from assistive tech with a role-less ghost header, as upstream's loading frame Lp", () =>
	{
		const title = "ImmutableTreeMap entrySet contains upstream PR";
		render(<SessionSkeleton title={title} />);

		expect(
			{
				hidden: screen.getByTestId("session-skeleton").getAttribute("aria-hidden"),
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
				hidden: "true",
				toolbar: null,
				titleHidden: true,
			},
		);
	});
});
