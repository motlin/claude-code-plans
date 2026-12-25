// @vitest-environment jsdom

import {cleanup, fireEvent, render, screen} from "@testing-library/react";
import type {ReactNode} from "react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";

import {ErrorDetails} from "../src/components/error-details";
import {SendRejectedCard} from "../src/components/send-rejected-card";
import {CompactScope} from "./fizzy-lake-off";

afterEach(() =>
{
	cleanup();
	vi.restoreAllMocks();
});

function renderCard(nonResendable = false)
{
	const onRetry = vi.fn<() => void>();
	const onDismiss = vi.fn<() => void>();
	const view = render(
		<SendRejectedCard
			rejection={
			{
				prompt: "hi",
				message: "send failed:\n  pane 3 is gone",
				nonResendable,
			}}
			onRetry={onRetry}
			onDismiss={onDismiss}
		/>,
	);
	return {
		...view,
		onRetry,
		onDismiss,
	};
}

const buttonNames = () =>
	screen.getAllByRole("button").map((button) => button.getAttribute("aria-label") ?? button.textContent);

describe("SendRejectedCard", () =>
{
	it("announces upstream's generic headline and hint", () =>
	{
		renderCard();

		expect(screen.getByRole("alert").textContent).toEqual(
			"Something went wrong Try sending your message again. If it keeps failing, the error details show why.",
		);
	});

	it("orders its buttons Dismiss, View details, Try again, Copy details", () =>
	{
		renderCard();

		expect(buttonNames()).toEqual(["Dismiss", "View details", "Try again", "Copy details"]);
	});

	it("draws View details as upstream's end-caret cds fold: text-primary label, then the CaretDownSmall caret", () =>
	{
		renderCard();
		const toggle = screen.getByRole(
			"button",
			{
				name: "View details",
			},
		);

		expect(
			{
				root: toggle.closest("[data-cds=Collapsible]")?.className,
				className: toggle.className,
				children: [...toggle.children].map((child) => (
				{
					tag: child.tagName,
					className: child.getAttribute("class"),
					icon: child.getAttribute("data-cds"),
					text: child.textContent,
				})),
			},
		).toStrictEqual(
			{
				root: "flex flex-col self-stretch",
				className:
					"cds-reset group/clp inline-flex w-fit items-center gap-1.5 border-0 select-none outline-none focus-visible:outline-hidden font-sans font-control-regular transition-shadow duration-[60ms] focus-visible:shadow-focus rounded data-[disabled]:opacity-40 data-[disabled]:pointer-events-none shrink-0 whitespace-nowrap text-footnote text-secondary hover:text-primary",
				children: [
					{
						tag: "SPAN",
						className: "text-primary",
						icon: null,
						text: "View details",
					},
					{
						tag: "svg",
						className:
							"transition-transform duration-[60ms] motion-reduce:transition-none -rotate-90 page-rtl:rotate-90 group-data-[panel-open]/clp:rotate-0 group-data-[panel-open]/clp:page-rtl:rotate-0 ms-auto",
						icon: "Icon",
						text: "",
					},
				],
			},
		);
	});

	it("opens the details by default and collapses them, unmounting the message", () =>
	{
		const {container} = renderCard();
		const toggle = screen.getByRole(
			"button",
			{
				name: "View details",
			},
		);

		expect(
			{
				expanded: toggle.getAttribute("aria-expanded"),
				message: container.querySelector("[data-api-error-details] .whitespace-pre-wrap")?.textContent,
			},
		).toEqual(
			{
				expanded: "true",
				message: "send failed:\n  pane 3 is gone",
			},
		);

		fireEvent.click(toggle);

		expect(
			{
				expanded: toggle.getAttribute("aria-expanded"),
				message: container.querySelector("[data-api-error-details] .whitespace-pre-wrap"),
				buttons: buttonNames(),
			},
		).toEqual(
			{
				expanded: "false",
				message: null,
				buttons: ["Dismiss", "View details", "Try again"],
			},
		);
	});

	it("drops Try again and swaps the hint for a prompt that cannot be resent", () =>
	{
		renderCard(true);

		expect(
			{
				alert: screen.getByRole("alert").textContent,
				buttons: buttonNames(),
			},
		).toEqual(
			{
				alert: "Something went wrong Your message didn’t send. Check the error details before sending it again.",
				buttons: ["Dismiss", "View details", "Copy details"],
			},
		);
	});

	it("wires Try again, Dismiss and Copy details", () =>
	{
		const writeText = vi.fn<(text: string) => Promise<void>>(async () => {});
		Object.defineProperty(
			navigator,
			"clipboard",
			{
				configurable: true,
				value:
				{
					writeText,
				},
			},
		);
		const {onRetry, onDismiss} = renderCard();

		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Try again",
				},
			),
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Dismiss",
				},
			),
		);
		fireEvent.click(
			screen.getByRole(
				"button",
				{
					name: "Copy details",
				},
			),
		);

		expect(
			{
				retry: onRetry.mock.calls.length,
				dismiss: onDismiss.mock.calls.length,
				copied: writeText.mock.calls,
			},
		).toEqual(
			{
				retry: 1,
				dismiss: 1,
				copied: [["send failed:\n  pane 3 is gone"]],
			},
		);
	});

	it("uses upstream's card shell, ErrorDetails' density tokens, and lets the details row wrap on a phone", () =>
	{
		const {container} = renderCard();
		const card = container.querySelector("[data-testid=send-rejected-card]");
		const row = screen.getByRole(
			"button",
			{
				name: "View details",
			},
		).parentElement;

		expect(
			{
				card: card?.className,
				row: row?.className,
				panel: card?.querySelector("[data-api-error-details]")?.className,
				box: card?.querySelector("[data-api-error-details]")?.firstElementChild?.className,
			},
		).toStrictEqual(
			{
				card: "card-outline-layer flex w-fit min-w-[min(480px,100%)] max-w-full flex-col py-lg vh-max-420:py-sm overflow-clip rounded-card select-text",
				row: "flex min-w-0 max-w-full flex-wrap items-center gap-x-lg gap-y-sm px-lg vh-max-420:px-sm pt-lg vh-max-420:pt-1",
				panel: "px-lg vh-max-420:px-sm pt-md",
				box: "relative flex flex-col gap-xs rounded-card bg-alpha-1 py-sm ps-md text-footnote text-secondary min-h-[calc(var(--cds-h-control)+--spacing(2))] pe-[calc(var(--cds-h-control)+--spacing(1)+var(--cds-pad-sm))]",
			},
		);
	});

	it("scrolls a long message in a focusable Details group; a short one, or an API error card's body, takes no focus", () =>
	{
		const details =
		{
			body: "send failed:\n  pane 3 is gone",
			status: 500,
		};
		const region = (container: HTMLElement) =>
		{
			const body = container.querySelector("[data-api-error-details] .whitespace-pre-wrap");
			const parent = body?.parentElement;
			return {
				text: parent?.textContent,
				className: parent?.className,
				tabindex: parent?.getAttribute("tabindex"),
				role: parent?.getAttribute("role"),
				label: parent?.getAttribute("aria-label"),
			};
		};
		const className =
			"epitaxy-scroll-clamp scroll-fade-y focus-visible:outline-hidden focus-visible:shadow-focus ms-outset flex max-h-[min(12lh,35vh)] flex-col overflow-y-auto rounded-xs ps-1 [--cds-outset-x:--spacing(1)] scroll-fade-size-4 vh-max-420:max-h-16 focus-visible:scroll-fade-hide-top focus-visible:scroll-fade-hide-bottom print:max-h-none";
		const short = region(renderCard().container);
		cleanup();
		vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(200);
		vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(100);
		const long = region(renderCard().container);
		cleanup();
		const unscrolled = region(render(<ErrorDetails details={details} inCard defaultOpen />).container);
		cleanup();
		const withFacts = region(render(<ErrorDetails details={details} inCard defaultOpen scrolls />).container);

		expect(
			{
				short,
				long,
				unscrolled,
				withFacts,
			},
		).toStrictEqual(
			{
				short:
				{
					text: details.body,
					className,
					tabindex: null,
					role: null,
					label: null,
				},
				long:
				{
					text: details.body,
					className,
					tabindex: "0",
					role: "group",
					label: "Details",
				},
				unscrolled:
				{
					text: `${details.body}Status: 500`,
					className:
						"relative flex flex-col gap-xs rounded-card bg-alpha-1 py-sm ps-md text-footnote text-secondary min-h-[calc(var(--cds-h-control)+--spacing(2))] pe-[calc(var(--cds-h-control)+--spacing(1)+var(--cds-pad-sm))]",
					tabindex: null,
					role: null,
					label: null,
				},
				withFacts:
				{
					text: details.body,
					className,
					tabindex: "0",
					role: "group",
					label: "Details",
				},
			},
		);
	});

	it("right-aligns a wrapping actions group so Try again drops under View details on a phone", () =>
	{
		renderCard();
		const group = screen.getByRole(
			"group",
			{
				name: "Something went wrong",
			},
		);

		expect(
			{
				group: group.className,
				buttons: [...group.children].map((child) => child.textContent),
				actions: group.parentElement?.className,
			},
		).toStrictEqual(
			{
				group: "contents",
				buttons: ["Try again"],
				actions: "ms-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-sm",
			},
		);
	});

	it("gates the details panel's height animation and the caret's rotation under reduced motion", () =>
	{
		const {container} = renderCard();
		const panel = container.querySelector("[data-api-error-details] .whitespace-pre-wrap")?.closest("[data-open]");
		const caret = screen
			.getByRole(
				"button",
				{
					name: "View details",
				},
			)
			.querySelector("svg");

		expect(
			{
				panelAnimated: panel?.getAttribute("class")?.split(/\s+/).includes("transition-[height]"),
				panelReduced: panel?.getAttribute("class")?.split(/\s+/).includes("motion-reduce:transition-none"),
				caretReduced: caret?.getAttribute("class")?.split(/\s+/).includes("motion-reduce:transition-none"),
			},
		).toStrictEqual(
			{
				panelAnimated: true,
				panelReduced: true,
				caretReduced: true,
			},
		);
	});
});

describe("SendRejectedCard on the shared error card shell", () =>
{
	const shell = (wrap: (card: ReactNode) => ReactNode) =>
	{
		const {container} = render(
			wrap(
				<SendRejectedCard
					rejection={
					{
						prompt: "hi",
						message: "send failed",
						nonResendable: false,
					}}
					onRetry={() =>
					{
					}}
					onDismiss={() =>
					{
					}}
				/>,
			),
		);
		const card = container.querySelector("[data-testid=send-rejected-card]");
		const [alert, header, hintRow] = [...(card?.children ?? [])];
		return {
			alert: alert?.getAttribute("role"),
			header: header?.className,
			slots: [...(header?.children ?? [])].map((child) => child.className),
			dismiss: header?.querySelector("button")?.getAttribute("aria-label"),
			hintRow: hintRow?.className,
			hint: hintRow?.firstElementChild?.className,
		};
	};

	it("draws the shell's comfortable header and hint row under fizzy-lake panels", () =>
	{
		expect(shell((card): ReactNode => card)).toStrictEqual(
			{
				alert: "alert",
				header: "flex items-start gap-xs px-lg vh-max-420:px-sm text-body contain-inline-size",
				slots: [
					"flex h-[1lh] shrink-0 items-center",
					"min-w-0 grow text-body-medium text-primary break-words",
					"-me-pad-xs flex h-[1lh] shrink-0 items-center vh-max-420:me-0",
				],
				dismiss: "Dismiss",
				hintRow:
					"flex flex-col gap-md px-lg vh-max-420:px-sm pt-sm vh-max-420:pt-1 empty:hidden contain-inline-size",
				hint: "text-body text-secondary whitespace-pre-line break-words",
			},
		);
	});

	it("draws the shell's pre-panels compact header and hint row with panels off", () =>
	{
		expect(shell((card) => <CompactScope>{card}</CompactScope>)).toStrictEqual(
			{
				alert: "alert",
				header: "flex items-start gap-xs px-lg vh-max-420:px-sm text-body contain-inline-size",
				slots: [
					"flex h-[1lh] shrink-0 items-center",
					"min-w-0 grow text-body-medium text-primary break-words",
					"-me-pad-xs flex h-[1lh] shrink-0 items-center vh-max-420:me-0",
				],
				dismiss: "Dismiss",
				hintRow:
					"flex flex-col gap-md px-lg vh-max-420:px-sm pt-sm vh-max-420:pt-1 empty:hidden contain-inline-size",
				hint: "text-body text-secondary whitespace-pre-line break-words",
			},
		);
	});
});
