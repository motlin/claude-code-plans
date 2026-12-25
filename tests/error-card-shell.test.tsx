// @vitest-environment jsdom

import {cleanup, fireEvent, render} from "@testing-library/react";
import {afterEach, describe, expect, it, vi} from "vite-plus/test";

import {ErrorCardShell} from "../src/components/error-card-shell";
import {CompactScope} from "./fizzy-lake-off";

const HEADLINE = "Couldn’t complete that";
const HINT = "/permissions doesn’t take arguments here. Remove the text after the command, then send it again.";
/** Upstream's `UsageGaugeHigh` (the `usage` card icon): arc, needle toward the high end, hub. */
const USAGE_GAUGE_HIGH = [
	"M5.94 19.66a8.86 8.86 0 1 1 12.12 0",
	"m12 13.2 3.76 2.17",
	"M13.15 13.2a1.15 1.15 0 1 1-2.3 0 1.15 1.15 0 0 1 2.3 0Z",
];

afterEach(cleanup);

describe("ErrorCardShell", () =>
{
	it("draws upstream's literal card: sr-only alert, sr-only status, warning header with Dismiss, hint row", () =>
	{
		const {container} = render(
			<ErrorCardShell
				headline={HEADLINE}
				hint={HINT}
				icon="warning"
				announce="alert"
				status="Trying again"
				onDismiss={() =>
				{
				}}
			/>,
		);
		const root = container.firstElementChild;
		const [alert, status, header, hintRow] = [...(root?.children ?? [])];
		const [iconSlot, headline, dismissSlot] = [...(header?.children ?? [])];
		const icon = iconSlot?.firstElementChild;
		const dismiss = dismissSlot?.firstElementChild;

		expect(
			{
				root: root?.className,
				childCount: root?.children.length,
				alert:
				{
					tag: alert?.tagName,
					className: alert?.className,
					role: alert?.getAttribute("role"),
					text: alert?.textContent,
				},
				status:
				{
					tag: status?.tagName,
					className: status?.className,
					role: status?.getAttribute("role"),
					live: status?.getAttribute("aria-live"),
					text: status?.textContent,
				},
				header: header?.className,
				iconSlot: iconSlot?.className,
				icon:
				{
					className: icon?.getAttribute("class"),
					hidden: icon?.getAttribute("aria-hidden"),
				},
				headline:
				{
					tag: headline?.tagName,
					className: headline?.className,
					text: headline?.textContent,
					hasId: headline?.id !== "",
				},
				dismissSlot: dismissSlot?.className,
				dismiss:
				{
					tag: dismiss?.tagName,
					type: dismiss?.getAttribute("type"),
					label: dismiss?.getAttribute("aria-label"),
					className: dismiss?.className,
					glyph: dismiss?.querySelector("svg")?.getAttribute("class"),
				},
				hintRow: hintRow?.className,
				hint:
				{
					tag: hintRow?.firstElementChild?.tagName,
					className: hintRow?.firstElementChild?.className,
					text: hintRow?.textContent,
				},
			},
		).toStrictEqual(
			{
				root: "card-outline-layer flex w-fit min-w-[min(480px,100%)] max-w-full flex-col py-lg vh-max-420:py-sm overflow-clip rounded-card select-text",
				childCount: 4,
				alert:
				{
					tag: "SPAN",
					className: "sr-only",
					role: "alert",
					text: `${HEADLINE} ${HINT}`,
				},
				status:
				{
					tag: "SPAN",
					className: "sr-only",
					role: "status",
					live: "polite",
					text: "Trying again",
				},
				header: "flex items-start gap-xs px-lg vh-max-420:px-sm text-body contain-inline-size",
				iconSlot: "flex h-[1lh] shrink-0 items-center",
				icon:
				{
					className:
						"lucide lucide-triangle-exclamation-point lucide-alert-triangle lucide-triangle-alert shrink-0 text-danger",
					hidden: "true",
				},
				headline:
				{
					tag: "SPAN",
					className: "min-w-0 grow text-body-medium text-primary break-words",
					text: HEADLINE,
					hasId: true,
				},
				dismissSlot: "-me-pad-xs flex h-[1lh] shrink-0 items-center vh-max-420:me-0",
				dismiss:
				{
					tag: "BUTTON",
					type: "button",
					label: "Dismiss",
					className:
						"inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-r5 p-0 text-secondary transition-colors hover:bg-fill-ghost-hover hover:text-primary hide-focus-ring focus-visible:outline-hidden focus-visible:shadow-focus",
					glyph: "lucide lucide-x size-4",
				},
				hintRow:
					"flex flex-col gap-md px-lg vh-max-420:px-sm pt-sm vh-max-420:pt-1 empty:hidden contain-inline-size",
				hint:
				{
					tag: "SPAN",
					className: "text-body text-secondary whitespace-pre-line break-words",
					text: HINT,
				},
			},
		);
	});

	it("draws a headline-only card: no Dismiss slot and an empty, hidden hint row", () =>
	{
		const {container} = render(<ErrorCardShell headline={HEADLINE} icon="warning" />);
		const root = container.firstElementChild;
		const [header, hintRow] = [...(root?.children ?? [])];

		expect(
			{
				childCount: root?.childElementCount,
				header: [...(header?.children ?? [])].map((child) => child.className),
				headline: header?.textContent,
				hintRow: hintRow?.className,
				hintRowChildren: hintRow?.childElementCount,
			},
		).toStrictEqual(
			{
				childCount: 2,
				header: [
					"flex h-[1lh] shrink-0 items-center",
					"min-w-0 grow text-body-medium text-primary break-words",
				],
				headline: HEADLINE,
				hintRow:
					"flex flex-col gap-md px-lg vh-max-420:px-sm pt-sm vh-max-420:pt-1 empty:hidden contain-inline-size",
				hintRowChildren: 0,
			},
		);
	});

	it("announces only the headline when there is no hint", () =>
	{
		const {getByRole} = render(<ErrorCardShell headline={HEADLINE} icon="warning" announce="alert" />);

		expect(getByRole("alert").textContent).toBe(`${HEADLINE} `);
	});

	it("calls onDismiss on click and keeps focus where it was on mouse down", () =>
	{
		const onDismiss = vi.fn<() => void>();
		const {getByRole, getByTestId} = render(
			<>
				<textarea data-testid="composer" />
				<ErrorCardShell headline={HEADLINE} hint={HINT} icon="warning" announce="alert" onDismiss={onDismiss} />
			</>,
		);
		const composer = getByTestId("composer");
		composer.focus();
		const dismiss = getByRole(
			"button",
			{
				name: "Dismiss",
			},
		);

		const mouseDownAllowed = fireEvent.mouseDown(dismiss);
		fireEvent.click(dismiss);

		expect(
			{
				mouseDownAllowed,
				calls: onDismiss.mock.calls.length,
				focused: document.activeElement === composer,
			},
		).toStrictEqual(
			{
				mouseDownAllowed: false,
				calls: 1,
				focused: true,
			},
		);
	});

	it("draws no Dismiss without onDismiss and no alert without announce", () =>
	{
		const {container} = render(<ErrorCardShell headline={HEADLINE} hint={HINT} icon="usage" />);
		const root = container.firstElementChild;

		expect(
			{
				children: [...(root?.children ?? [])].map((child) => child.className),
				header: [...(root?.firstElementChild?.children ?? [])].map((child) => child.getAttribute("class")),
				icon: root?.querySelector("svg")?.getAttribute("class"),
				glyph: [...(root?.querySelectorAll("svg path") ?? [])].map((path) => path.getAttribute("d")),
				busy: root?.getAttribute("aria-busy"),
				buttons: container.querySelectorAll("button").length,
				alerts: container.querySelectorAll("[role=alert]").length,
			},
		).toStrictEqual(
			{
				children: [
					"flex items-start gap-xs px-lg vh-max-420:px-sm text-body contain-inline-size",
					"flex flex-col gap-md px-lg vh-max-420:px-sm pt-sm vh-max-420:pt-1 empty:hidden contain-inline-size",
				],
				header: [
					"flex h-[1lh] shrink-0 items-center",
					"min-w-0 grow text-body-medium text-primary break-words",
				],
				icon: "shrink-0 text-danger",
				glyph: USAGE_GAUGE_HIGH,
				busy: null,
				buttons: 0,
				alerts: 0,
			},
		);
	});

	it("draws upstream's options row and note after the hint, and marks the card busy", () =>
	{
		const {container} = render(
			<ErrorCardShell
				headline={HEADLINE}
				hint={HINT}
				icon="warning"
				busy
				options={<button type="button">Try again</button>}
				note="Retrying uses the same model."
			/>,
		);
		const root = container.firstElementChild;
		const hintRow = root?.children[1];

		expect(
			{
				busy: root?.getAttribute("aria-busy"),
				hintRow: [...(hintRow?.children ?? [])].map((child) => (
				{
					tag: child.tagName,
					className: child.className,
					text: child.textContent,
				})),
			},
		).toStrictEqual(
			{
				busy: "true",
				hintRow: [
					{
						tag: "SPAN",
						className: "text-body text-secondary whitespace-pre-line break-words",
						text: HINT,
					},
					{
						tag: "DIV",
						className: "flex flex-wrap items-center gap-1 empty:hidden",
						text: "Try again",
					},
					{
						tag: "SPAN",
						className: "text-footnote text-secondary empty:hidden",
						text: "Retrying uses the same model.",
					},
				],
			},
		);
	});
});

describe("ErrorCardShell icon map", () =>
{
	it("draws each kind with upstream's shared-18 icon name and ink (uv/V3)", () =>
	{
		const kinds = ["warning", "usage", "offline", "info"] as const;
		const drawn = kinds.map((icon) =>
		{
			const {container} = render(<ErrorCardShell headline={HEADLINE} icon={icon} />);
			const svg = container.querySelector("svg");
			cleanup();
			return {
				icon,
				className: svg?.getAttribute("class"),
				cds: svg?.getAttribute("data-cds"),
				hidden: svg?.getAttribute("aria-hidden"),
			};
		});

		expect(drawn).toStrictEqual([
			{
				icon: "warning",
				className:
					"lucide lucide-triangle-exclamation-point lucide-alert-triangle lucide-triangle-alert shrink-0 text-danger",
				cds: "Icon",
				hidden: "true",
			},
			{
				icon: "usage",
				className: "shrink-0 text-danger",
				cds: "Icon",
				hidden: "true",
			},
			{
				icon: "offline",
				className: "lucide lucide-cloud-off shrink-0 text-secondary",
				cds: "Icon",
				hidden: "true",
			},
			{
				icon: "info",
				className: "lucide lucide-info shrink-0 text-secondary",
				cds: "Icon",
				hidden: "true",
			},
		]);
	});
});

describe("ErrorCardShell density", () =>
{
	const metrics = (root: Element | null | undefined) =>
	{
		const [header, hintRow] = [...(root?.children ?? [])];
		return {
			scope: root?.parentElement?.closest("[data-density]")?.getAttribute("data-density") ?? null,
			header: header?.className,
			dismissSlot: header?.lastElementChild?.className,
			hintRow: hintRow?.className,
		};
	};
	const SPACING =
	{
		header: "flex items-start gap-xs px-lg vh-max-420:px-sm text-body contain-inline-size",
		dismissSlot: "-me-pad-xs flex h-[1lh] shrink-0 items-center vh-max-420:me-0",
		hintRow: "flex flex-col gap-md px-lg vh-max-420:px-sm pt-sm vh-max-420:pt-1 empty:hidden contain-inline-size",
	};

	it("draws upstream's verbatim cds spacing in any scope, leaving the values to the nearest data-density", () =>
	{
		const panels = metrics(
			render(
				<ErrorCardShell
					headline={HEADLINE}
					hint={HINT}
					icon="warning"
					onDismiss={() =>
					{
					}}
				/>,
			).container.firstElementChild,
		);
		cleanup();
		const compact = metrics(
			render(
				<CompactScope>
					<ErrorCardShell
						headline={HEADLINE}
						hint={HINT}
						icon="warning"
						onDismiss={() =>
						{
						}}
					/>
				</CompactScope>,
			).container.querySelector("[data-density]")?.firstElementChild,
		);

		expect(
			{
				panels,
				compact,
			},
		).toStrictEqual(
			{
				panels:
				{
					scope: null,
					...SPACING,
				},
				compact:
				{
					scope: "compact",
					...SPACING,
				},
			},
		);
	});
});
