import {within} from "@testing-library/react";

import {cdsButtonAnatomy, restingCdsButton} from "./cds-button-anatomy";

/**
 * The shape of an open CoachMark, read the way upstream's cds CoachMark builds it: a titled mark has no leading
 * icon, an h2 title row holding the 24px Dismiss in a 1lh slot, a full-white body labelled by the title, and its
 * action (a small primary Button) inside the gap-xs column; the arrow sits 10px out so it overlaps the card by 2px on every side.
 */
export function coachMarkLayout(dialog: HTMLElement)
{
	const dismiss = within(dialog).getByRole(
		"button",
		{
			name: "Dismiss",
		},
	);
	const heading = within(dialog).queryByRole("heading");
	const column = dialog.querySelector(":scope > .flex.flex-col.gap-xs");
	const action = [...dialog.querySelectorAll("button")].find((button) => button !== dismiss);
	const arrow = dialog.querySelector(":scope > :first-child");
	return {
		leadingIcons: [...dialog.querySelectorAll("svg")].filter(
			(svg) => svg.closest("button") === null && arrow?.contains(svg) !== true,
		).length,
		headingTag: heading?.tagName ?? null,
		headingRowHoldsDismiss: heading?.parentElement?.contains(dismiss) ?? null,
		labelledByHeading: heading !== null && dialog.getAttribute("aria-labelledby") === heading.id,
		ariaLabel: dialog.getAttribute("aria-label"),
		dimmedBody: dialog.querySelector(".text-white\\/85") !== null,
		dismissSlot: dismiss.parentElement?.className ?? null,
		dismissClass: dismiss.className.includes("size-6"),
		actionInColumn: action === undefined ? null : column?.contains(action) === true,
		action: action === undefined ? null : cdsButtonAnatomy(action),
		arrowOffsets: (arrow?.className ?? "")
			.split(" ")
			.filter((name) => /^data-\[side=\w+\]:(top|bottom|left|right)-/.test(name)),
	};
}

export const DISMISS_SLOT = "ml-auto flex size-[1lh] shrink-0 items-center justify-center";

export const ARROW_OFFSETS = [
	"data-[side=top]:bottom-[-10px]",
	"data-[side=bottom]:top-[-10px]",
	"data-[side=left]:right-[-18px]",
	"data-[side=right]:left-[-18px]",
];

/** A titled mark with no action (upstream's Try auto mode mark). */
export const TITLED_LAYOUT =
{
	leadingIcons: 0,
	headingTag: "H2",
	headingRowHoldsDismiss: true,
	labelledByHeading: true,
	ariaLabel: null,
	dimmedBody: false,
	dismissSlot: DISMISS_SLOT,
	dismissClass: true,
	actionInColumn: null,
	action: null,
	arrowOffsets: ARROW_OFFSETS,
};

/**
 * A titled mark with an action (upstream's Changes and Files tree marks): a size="sm" primary cds Button, painted the
 * same black primary on the accent card.
 */
export function titledLayoutWithAction(label: string): ReturnType<typeof coachMarkLayout>
{
	return {
		...TITLED_LAYOUT,
		actionInColumn: true,
		action: restingCdsButton("primary", label, "sm"),
	};
}
